/**
 * Deterministisches, ERKLÄRBARES Matching (Sprint 6) — kein LLM, reproduzierbar.
 * score = 45 % Skill-Überdeckung + 25 % Verfügbarkeits-Fit + 20 % Satz-Fit + 10 % Frische.
 * Liefert Score (0–100), Aufschlüsselung und eine Begründung im Klartext.
 * Sprint 9 ergänzt eine LLM-Erklärung — der Score selbst bleibt deterministisch.
 *
 * ---------------------------------------------------------------------------
 * v1.59.0 — Eine Pflichtanforderung kostet keine Punkte, sie schließt aus.
 *
 * Bis hierher zählte das Matching: Wer sieben von zehn Anforderungen
 * erfüllte, bekam 70 Prozent, egal welche drei fehlten. Das ist die falsche
 * Rechnung. Ein Projekt, das "Zulassung als Wirtschaftsprüfer" verlangt,
 * hat keinen 70-Prozent-Treffer in jemandem, der sie nicht hat — es hat
 * keinen Treffer.
 *
 * Seit v1.42.0 liest der Anfrageleser Must und Nice getrennt aus, und sie
 * stehen am Projekt. Benutzt hat sie bisher nur die Vorlage, nicht das
 * Matching. Das holt diese Fassung nach:
 *
 *   - Fehlt eine Pflichtanforderung, ist der Treffer raus. Nicht abgewertet,
 *     sondern ausgeschlossen, mit Nennung der Anforderung.
 *   - Die Kür zählt weiter in Punkten. Sie ist der Unterschied zwischen
 *     "geht" und "passt gut".
 *
 * Ausgeschlossene verschwinden nicht, sie stehen unten und tragen den
 * Grund. Wer eine Liste bauen will, in der jemand fehlt, soll sehen, warum
 * er fehlt — und die Anforderung notfalls streichen.
 */
const fmt = (d) => (d ? new Date(d).toLocaleDateString('de-DE') : null);

/** Eine Liste aus einer JSON-Spalte, tolerant gegen alles, was da stehen kann. */
function alsListe(w) {
  if (!w) return [];
  const v = typeof w === 'string' ? (() => { try { return JSON.parse(w); } catch { return []; } })() : w;
  return Array.isArray(v) ? v.map(String).filter(Boolean) : [];
}

/**
 * Welche Anforderungen ein Profil belegt und welche nicht.
 *
 * Dieselbe Regel wie in utils/vorlage.js, bewusst grob: Steht eines der
 * tragenden Wörter einer Anforderung im Profil, gilt sie als belegt. Das
 * ist eine Vorsortierung für einen Menschen, kein Urteil.
 *
 * Die Füllwörter müssen draußen bleiben. Ohne die Liste würde "Erfahrung
 * im Maschinenbau" schon durch das Wort "Erfahrung" irgendwo im Profil
 * als belegt gelten, und dann belegt jede Anforderung sich selbst.
 */
const FUELLWOERTER = [
  // Inhaltsleere Beiwörter aus Ausschreibungstexten
  'erfahrung', 'erfahrungen', 'kenntnis', 'kenntnisse', 'sehr', 'gute', 'guter', 'gutes',
  'fundierte', 'fundiert', 'mehrjährige', 'mehrjaehrige', 'nachweisbare', 'nachweislich',
  'bereich', 'bereichen', 'sowie', 'vorzugsweise', 'insbesondere', 'idealerweise',
  'umfeld', 'themen', 'einschlägige', 'einschlaegige', 'ausgeprägte', 'ausgepraegte',
  // Kurze Funktionswörter. Sie müssen ausdrücklich hier stehen, seit die
  // Längengrenze bei drei Zeichen liegt — "als" findet sich in jedem Text.
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einer', 'eines', 'einem',
  'und', 'oder', 'mit', 'für', 'fuer', 'von', 'vom', 'bei', 'aus', 'auf', 'ist', 'sind',
  'als', 'wie', 'zum', 'zur', 'ins', 'ihre', 'ihrer', 'sich', 'ihr', 'nach', 'über', 'ueber',
];

function deckung(anforderungen, heuhaufen) {
  const h = String(heuhaufen || '').toLowerCase();
  const treffer = []; const luecken = [];
  for (const a of anforderungen) {
    /*
     * Der Bindestrich trennt, er verbindet nicht. "Carve-out-Erfahrung"
     * muss zu "carve" und "out" werden, sonst sucht man im Profil nach
     * genau dieser Zeichenkette und findet sie nie — obwohl "Carve-out"
     * dort steht. Das ist mir beim ersten Probelauf passiert.
     */
    /*
     * Drei Zeichen als Untergrenze, nicht vier.
     *
     * "SAP-Kenntnisse" wäre sonst nie belegt: "kenntnisse" ist ein
     * Füllwort, "sap" hat drei Zeichen und fiel durch. Dasselbe galt für
     * ERP, M&A, CRO, IFRS, GmbH — also genau die Begriffe, die am
     * meisten aussagen. Der Preis dafür steht oben: Kurze Funktionswörter
     * müssen einzeln ausgeschlossen werden.
     */
    const woerter = String(a).toLowerCase()
      .replace(/[^a-zäöüß0-9]+/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !FUELLWOERTER.includes(w));
    const gefunden = woerter.length ? woerter.some((w) => h.includes(w)) : false;
    (gefunden ? treffer : luecken).push(a);
  }
  return { treffer, luecken };
}

function computeMatch({
  project, projectSkillIds, expertSkillIds, latestAvail, latestRate,
  freshnessScore, nichtBestaetigt,
  // v1.59.0: Was über die Skill-IDs hinaus im Profil steht — Kurzprofil,
  // Skillnamen, Referenztitel. Fehlt es, bleibt alles wie vorher.
  profilText = null,
}) {
  // 1) Skills
  const required = projectSkillIds.length;
  const matched = projectSkillIds.filter((id) => expertSkillIds.includes(id)).length;
  const skillFit = required ? matched / required : 1;
  const skillText = required ? `Skills ${matched}/${required}` : 'keine Skill-Anforderungen';

  // 2) Verfügbarkeit
  let availFit = 0.3;
  let availText = 'keine Verfügbarkeit hinterlegt';
  if (latestAvail) {
    const ab = latestAvail.ab_datum ? new Date(latestAvail.ab_datum) : null;
    const start = project.start ? new Date(project.start) : null;
    if (latestAvail.status === 'ausgebucht') {
      availFit = 0;
      availText = 'ausgebucht';
    } else if (latestAvail.status === 'sofort') {
      availFit = 1;
      availText = 'sofort verfügbar';
    } else {
      const pct = latestAvail.auslastung_prozent;
      const base = latestAvail.status === 'teilweise' ? Math.max(0.4, (pct || 50) / 100) : 1;
      if (!ab || !start || ab <= start) {
        availFit = base;
        availText = `verfügbar${ab ? ` ab ${fmt(ab)}` : ''}${pct ? ` (${pct} %)` : ''}`;
      } else {
        const tageZuSpaet = Math.ceil((ab - start) / 86400000);
        availFit = tageZuSpaet <= 60 ? base * 0.5 : 0.2;
        availText = `erst ab ${fmt(ab)} (${tageZuSpaet} Tage nach Projektstart)`;
      }
    }
    if (nichtBestaetigt) {
      availFit *= 0.5;
      availText += ', nicht bestätigt';
    }
  }

  // 3) Tagessatz
  let rateFit = 0.5;
  let rateText = 'kein Tagessatz hinterlegt';
  if (latestRate) {
    const von = latestRate.satz_von_eur;
    const bis = latestRate.satz_bis_eur || von;
    if (!project.tagessatz_bis_eur) {
      rateFit = 1;
      rateText = `Satz ${von}${bis !== von ? `–${bis}` : ''} € (kein Budgetlimit)`;
    } else if (von <= project.tagessatz_bis_eur) {
      rateFit = 1;
      rateText = `Satz ${von}${bis !== von ? `–${bis}` : ''} € passt zum Limit ${project.tagessatz_bis_eur} €`;
    } else if (von <= project.tagessatz_bis_eur * 1.1) {
      rateFit = 0.6;
      rateText = `Satz ${von} € knapp über Limit ${project.tagessatz_bis_eur} €`;
    } else {
      rateFit = 0.2;
      rateText = `Satz ${von} € deutlich über Limit ${project.tagessatz_bis_eur} €`;
    }
  }

  // 4) Frische
  const fresh = (freshnessScore || 0) / 100;

  /*
   * 5) Pflicht und Kür.
   *
   * Die Prüfung läuft gegen alles, was über das Profil bekannt ist: die
   * Skillnamen und, wenn übergeben, der Profiltext. Über die reinen
   * Skill-IDs wäre "Zulassung als Wirtschaftsprüfer" nie belegt, weil
   * niemand das als Skill anlegt.
   */
  const mussListe = alsListe(project.must_json);
  const kuerListe = alsListe(project.nice_json);
  const heuhaufen = profilText || '';

  const muss = deckung(mussListe, heuhaufen);
  const kuer = deckung(kuerListe, heuhaufen);

  // Ohne Profiltext lässt sich nichts prüfen. Dann wird auch nichts
  // behauptet: kein Ausschluss, keine Kür-Punkte, nur der alte Score.
  const pruefbar = Boolean(heuhaufen.trim());
  const ausgeschlossen = pruefbar && muss.luecken.length > 0;

  // Die Kür verschiebt den Score um höchstens zehn Punkte. Sie ist der
  // Unterschied zwischen "geht" und "passt gut", nicht zwischen ja und nein.
  const kuerFit = kuerListe.length ? kuer.treffer.length / kuerListe.length : 0;
  const kuerBonus = pruefbar && kuerListe.length ? Math.round(10 * kuerFit) : 0;

  const basis = Math.round(100 * (0.45 * skillFit + 0.25 * availFit + 0.2 * rateFit + 0.1 * fresh));
  const score = ausgeschlossen ? 0 : Math.min(100, basis + kuerBonus);

  const teile = [skillText, availText, rateText, `Profilfrische ${freshnessScore || 0}/100`];
  if (pruefbar && mussListe.length) {
    teile.unshift(ausgeschlossen
      ? `Pflicht nicht erfüllt: ${muss.luecken.join(', ')}`
      : `alle ${mussListe.length} Pflichtanforderungen belegt`);
  }
  if (pruefbar && kuerListe.length && !ausgeschlossen) {
    teile.push(`Kür ${kuer.treffer.length}/${kuerListe.length}`);
  }

  return {
    score,
    ausgeschlossen,
    // Was fehlt, steht beim Namen. Wer eine Anforderung für zu streng
    // hält, soll sie streichen können, statt sich zu wundern.
    fehlende_pflicht: ausgeschlossen ? muss.luecken : [],
    pflicht: { erfuellt: muss.treffer, fehlend: muss.luecken, gesamt: mussListe.length },
    kuer: { erfuellt: kuer.treffer, fehlend: kuer.luecken, gesamt: kuerListe.length },
    breakdown: {
      skills: Math.round(skillFit * 100),
      verfuegbarkeit: Math.round(availFit * 100),
      satz: Math.round(rateFit * 100),
      frische: freshnessScore || 0,
      kuer: kuerListe.length ? Math.round(kuerFit * 100) : null,
    },
    begruendung: teile.join(' · '),
  };
}

module.exports = { computeMatch, deckung, alsListe, FUELLWOERTER };
