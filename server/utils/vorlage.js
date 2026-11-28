/**
 * v1.43.0 — Eine Vorlage bauen: Auswahl, Satz, Kurzfitting.
 *
 * Alles, was der Empfänger später sieht, wird beim Erstellen eingefroren.
 * Ändert ein Experte danach sein Profil oder seinen Satz, ändert sich die
 * verschickte Vorlage nicht. Eine Unterlage, die sich nachträglich wandelt,
 * ist keine Unterlage, und bei einem Tagessatz wäre das ein echtes Problem.
 */
const crypto = require('crypto');
const projektreferenzen = require('./projektreferenzen');
const { getLlmProvider } = require('../providers/llm');
const { hole: holeKurzprofil, enthaeltKlardaten } = require('./kurzprofil');

const STANDARD_AUFSCHLAG = 20;

/** Kennungen in der Reihenfolge der Auswahl: Profil A, Profil B, ... */
function kennungFuer(index) {
  if (index < 26) return `Profil ${String.fromCharCode(65 + index)}`;
  return `Profil ${index + 1}`;
}

/**
 * Der Aufschlag für einen Empfänger.
 *
 * Am Kunden gepflegt gewinnt, sonst der Hausstandard. Beim Erstellen jeder
 * Vorlage überschreibbar, und der dann verwendete Wert wird mitgespeichert.
 */
async function aufschlagFuer(db, { vendorUserId = null, ueberschreiben = null }) {
  if (ueberschreiben !== null && ueberschreiben !== undefined) return Number(ueberschreiben);
  if (vendorUserId) {
    const v = await db('vendor_profiles').where({ user_id: vendorUserId }).first();
    if (v?.aufschlag_prozent !== null && v?.aufschlag_prozent !== undefined) return Number(v.aufschlag_prozent);
  }
  return STANDARD_AUFSCHLAG;
}

/** Verkaufssatz aus Einkaufssatz und Aufschlag, in Cent. */
function satzMitAufschlag(einkaufCent, prozent) {
  if (!einkaufCent) return null;
  return Math.round(Number(einkaufCent) * (1 + Number(prozent || 0) / 100));
}

/**
 * Die Grenzen, innerhalb derer eine Zahl ein Tagessatz sein kann.
 *
 * Aus einem echten Fall: Im Profil stand 175, gemeint war ein Stundensatz.
 * Mit Aufschlag wurden daraus 210 EUR Tagessatz, und das stand so beim
 * Kunden. Ein Interim-Geschäftsführer für 210 EUR am Tag ist kein Angebot,
 * sondern ein Tippfehler, den jeder Leser sofort erkennt, nur unser System
 * eben nicht.
 *
 * Deshalb wird eine Zahl außerhalb dieser Grenzen nicht verwendet, sondern
 * gemeldet. Lieber "auf Anfrage" als eine Zahl, die das Angebot entwertet.
 */
const SATZ_MIN_EUR = 400;
const SATZ_MAX_EUR = 6000;

function satzPlausibel(eur) {
  const n = Number(eur);
  return Number.isFinite(n) && n >= SATZ_MIN_EUR && n <= SATZ_MAX_EUR;
}

/**
 * Der Tagessatz eines Experten für dieses Projekt, in Cent.
 *
 * Die Reihenfolge ist Absicht:
 *
 *   1. Was der Kandidat für DIESES Projekt genannt hat. Das ist die
 *      aktuellste und einzige wirklich verbindliche Angabe, denn er hat sie
 *      im Wissen um die Aufgabe gemacht.
 *   2. Der hinterlegte Satz, passend zum Arbeitsmodell.
 *   3. Der jüngste hinterlegte Satz überhaupt.
 *
 * Vorher stand Punkt 1 gar nicht in der Liste, obwohl die Angabe seit
 * v1.44.0 erhoben wird. Ein Kandidat, der 1.400 nennt und mit 210 vorgelegt
 * wird, ist ein verlorener Kandidat.
 *
 * `rates` führt Spannen; wir nehmen die Untergrenze. Was oben noch geht, ist
 * Verhandlungssache, und eine Vorlage, die zu hoch einsteigt, wird nicht
 * beantwortet.
 */
async function satzVon(db, expertId, { kategorie = null, projektId = null } = {}) {
  const warnungen = [];

  if (projektId) {
    const a = await db('applications')
      .where({ expert_id: expertId, project_id: projektId })
      .whereNotNull('wunsch_satz_eur')
      .orderBy('antwort_am', 'desc').first();
    if (a?.wunsch_satz_eur) {
      if (satzPlausibel(a.wunsch_satz_eur)) {
        return { cent: Math.round(Number(a.wunsch_satz_eur) * 100), quelle: 'wunsch', warnungen };
      }
      warnungen.push(`Der genannte Wunschsatz von ${a.wunsch_satz_eur} EUR sieht nicht nach einem Tagessatz aus.`);
    }
  }

  const alle = await db('rates').where({ expert_id: expertId }).orderBy('created_at', 'desc');
  if (!alle.length) return { cent: null, quelle: null, warnungen };

  const passend = kategorie ? alle.find((r) => r.kategorie === kategorie) : null;
  const r = passend || alle[0];
  const eur = r.satz_von_eur;

  if (!satzPlausibel(eur)) {
    // Nicht stillschweigend verwenden. 175 ist mit hoher Wahrscheinlichkeit
    // ein Stundensatz, der im falschen Feld gelandet ist.
    warnungen.push(`Der hinterlegte Satz von ${eur} EUR liegt außerhalb des Üblichen `
      + `(${SATZ_MIN_EUR} bis ${SATZ_MAX_EUR} EUR am Tag). Vermutlich ein Stundensatz im Tagessatzfeld. `
      + 'Im Profil steht deshalb "auf Anfrage".');
    return { cent: null, quelle: 'unplausibel', warnungen };
  }

  return { cent: Math.round(Number(eur) * 100), quelle: passend ? 'kategorie' : 'juengster', warnungen };
}

/* ------------------------------- Fitting ---------------------------------- */

const FITTING_PROMPT = `Du bist Staffing-Berater der Phalanx GmbH. Schreibe ein bis zwei
deutsche Sätze, warum dieses Profil zu dieser Anfrage passt. Der Text geht an den Kunden.

Regeln:
- Konkret auf die Anforderungen der Anfrage bezogen, nicht allgemein.
- KEINE Namen von Personen oder Firmen.
- Keine Werbesprache, keine Superlative, kein "ideal", kein "perfekt".
- Wenn eine Pflichtanforderung nicht belegt ist, benenne das offen in einem
  Halbsatz. Ein Kunde, der die Lücke selbst findet, vertraut der Vorlage nicht mehr.
- Antworte nur mit dem Text, ohne Anführungszeichen, ohne Vorrede.`;

/**
 * Ein Fitting erzeugen.
 *
 * Ohne Modell entsteht ein sachlicher Satz aus den Treffern. Der ist
 * langweilig, aber er stimmt, und du kannst ihn vor dem Versand überschreiben.
 */
async function baueFitting({ projekt, profilText, treffer = [], luecken = [], expert = null }) {
  try {
    const llm = getLlmProvider();
    const eingabe = [
      `Anfrage: ${projekt.name}`,
      projekt.beschreibung ? `Aufgabe: ${projekt.beschreibung}` : null,
      must(projekt).length ? `Must-haves: ${must(projekt).join('; ')}` : null,
      nice(projekt).length ? `Nice-to-have: ${nice(projekt).join('; ')}` : null,
      '',
      `Profil: ${profilText || '(kein Kurzprofil hinterlegt)'}`,
    ].filter(Boolean).join('\n');

    const text = await llm.matchExplain(
      { eingabe, breakdown: { treffer: treffer.length } },
      { EXPLAIN_PROMPT: FITTING_PROMPT },
    );
    const sauber = String(text || '').trim();
    // Auch hier gegen die echten Daten prüfen, nicht gegen eine Annahme.
    if (sauber && (!expert || !enthaeltKlardaten(sauber, expert))) return sauber;
  } catch { /* unten weiter */ }

  const teile = [];
  if (treffer.length) {
    teile.push(`Deckt ${treffer.length} der geforderten Punkte ab: ${treffer.slice(0, 4).join(', ')}.`);
  } else {
    teile.push('Die Eignung ergibt sich aus dem Profil, eine genaue Zuordnung zu den Anforderungen steht noch aus.');
  }
  if (luecken.length) teile.push(`Nicht belegt: ${luecken.slice(0, 3).join(', ')}.`);
  return teile.join(' ');
}

function must(p) { return alsListe(p.must_json); }
function nice(p) { return alsListe(p.nice_json); }
function alsListe(w) {
  if (!w) return [];
  const v = typeof w === 'string' ? (() => { try { return JSON.parse(w); } catch { return []; } })() : w;
  return Array.isArray(v) ? v.map(String) : [];
}

/**
 * Welche Anforderungen ein Profil belegt und welche nicht.
 *
 * Bewusst einfach: Steht ein Begriff aus der Anforderung in den Skills oder
 * im Profiltext, gilt er als belegt. Das ist grob, aber nachvollziehbar, und
 * es ist eine Vorsortierung für einen Menschen, kein Urteil.
 */
function deckung(anforderungen, { skills = [], text = '' }) {
  const heuhaufen = `${skills.join(' ')} ${text}`.toLowerCase();
  const treffer = []; const luecken = [];
  for (const a of anforderungen) {
    // Die tragenden Wörter einer Anforderung, nicht die Füllwörter.
    const woerter = String(a).toLowerCase()
      .replace(/[^a-zäöüß0-9\s-]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 3 && !['erfahrung', 'kenntnisse', 'sehr', 'gute', 'einer', 'eines', 'mit', 'und', 'oder', 'idealerweise'].includes(w));
    const gefunden = woerter.length ? woerter.some((w) => heuhaufen.includes(w)) : false;
    (gefunden ? treffer : luecken).push(a);
  }
  return { treffer, luecken };
}

/* ------------------------------ Zusammenbau -------------------------------- */

/**
 * Eine Vorlage mit Positionen anlegen.
 *
 * Alles wird hier eingefroren: Kurzprofil, Satz, Fitting. Danach ist die
 * Vorlage unabhängig davon, was sich im Profil ändert.
 */
/**
 * Welche Referenzen in den Vorschlag kommen, und in welcher Reihenfolge.
 *
 * Nicht einfach die jüngsten fünf: Eine Referenz, die eine Anforderung des
 * Projekts trifft, gehört nach oben, auch wenn sie drei Jahre alt ist. Ein
 * Kunde, der "Carve-out" ausgeschrieben hat, will den Carve-out sehen und
 * nicht das ERP-Projekt von letztem Jahr.
 */
function referenzenFuerKunden(alle, anforderungen = []) {
  const worte = anforderungen.flatMap((a) =>
    String(a).toLowerCase().split(/[^a-zäöüß]+/).filter((w) => w.length > 4));

  const bewertet = alle.map((r) => {
    const text = `${r.titel || ''} ${r.rolle || ''} ${r.branche || ''} ${r.ergebnis || ''}`.toLowerCase();
    return { r, treffer: worte.filter((w) => text.includes(w)).length };
  });
  bewertet.sort((a, b) => b.treffer - a.treffer); // stabil, also bleibt sonst die Zeitordnung
  return projektreferenzen.fuerKunden(bewertet.map((b) => b.r), 5);
}

async function baue(db, {
  tenantId, projekt, expertIds, empfaenger = {}, aufschlag = null,
  anschreiben = null, gueltigTage = 30, benutzerId = null, mitModell = true,
}) {
  const prozent = await aufschlagFuer(db, {
    vendorUserId: empfaenger.vendor_user_id || null, ueberschreiben: aufschlag,
  });

  const [vorlage] = await db('vorlagen').insert({
    tenant_id: tenantId,
    project_id: projekt.id,
    vendor_user_id: empfaenger.vendor_user_id || null,
    empfaenger_firma: empfaenger.firma || null,
    empfaenger_name: empfaenger.name || null,
    empfaenger_email: empfaenger.email || null,
    token: crypto.randomBytes(24).toString('base64url'),
    aufschlag_prozent: prozent,
    anschreiben: anschreiben || null,
    gueltig_bis: gueltigTage ? new Date(Date.now() + gueltigTage * 86400000) : null,
    created_by: benutzerId,
  }).returning('*');

  const anforderungen = [...must(projekt), ...nice(projekt)];
  const hinweise = [];
  let i = 0;

  for (const expertId of expertIds) {
    const e = await db('experts').where({ id: expertId, tenant_id: tenantId }).first();
    if (!e) continue;

    const kurzprofil = await holeKurzprofil(db, e);
    const skills = (await db('expert_skills').join('skills', 'skills.id', 'expert_skills.skill_id')
      .where('expert_id', e.id).select('skills.name')).map((s) => s.name);
    const { treffer, luecken } = deckung(anforderungen, { skills, text: `${kurzprofil || ''} ${e.kurzprofil || ''}` });

    const fitting = mitModell
      ? await baueFitting({ projekt, profilText: kurzprofil, treffer, luecken, expert: e })
      : null;

    // Beim Satz zählt zuerst, was der Kandidat für dieses Projekt genannt hat,
    // dann erst der hinterlegte Satz passend zum Arbeitsmodell.
    const satz = await satzVon(db, e.id, {
      kategorie: projekt.arbeitsmodell || null, projektId: projekt.id,
    });
    const einkauf = satz.cent;
    if (satz.warnungen.length) hinweise.push(`${e.vorname} ${e.nachname}: ${satz.warnungen.join(' ')}`);

    // Was neben dem Satz gilt. Der Kandidat sagt es in seiner Rückmeldung,
    // sonst steht es am Profil.
    const antwort = await db('applications')
      .where({ expert_id: e.id, project_id: projekt.id }).orderBy('antwort_am', 'desc').first();
    const hinweis = spesenHinweis(antwort?.antwort_notiz, e.spesen_regel);
    const avail = await db('availabilities').where({ expert_id: e.id }).orderBy('created_at', 'desc').first();

    await db('vorlage_positionen').insert({
      vorlage_id: vorlage.id,
      expert_id: e.id,
      kennung: kennungFuer(i),
      kurzprofil,
      fitting,
      profil_json: JSON.stringify({
        rolle: e.berufsbezeichnung || null,
        schwerpunkte: skills.slice(0, 10),
        treffer, luecken,
        /*
         * v1.57.0 — Die Referenzen gehören in den Vorschlag.
         *
         * Ein Kunde entscheidet nicht nach Kompetenzschlagworten, sondern
         * danach, ob jemand so etwas schon gemacht hat. Fünf Referenzen
         * mit Branche, Zeitraum und Ergebnis beantworten das; eine Liste
         * von Stichworten nicht.
         *
         * fuerKunden() lässt den Klarnamen des Auftraggebers und das
         * Volumen weg. Beides kann einen Kunden identifizieren, der nie
         * zugestimmt hat, in fremden Unterlagen aufzutauchen.
         */
        referenzen: referenzenFuerKunden(await projektreferenzen.liste(db, e.id), anforderungen),
        /*
         * v1.58.0 — "4 von 6 Referenzen bestätigt".
         *
         * Die eine Zahl, die ein Kunde nicht anzweifeln kann, weil sie
         * sich nicht behaupten lässt. Gezählt wird nur, wofür jemand
         * anderes geradesteht: das Haus oder der damalige Auftraggeber.
         * Die Selbstauskunft zählt nicht mit, sonst wäre die Zahl wertlos.
         */
        referenz_stand: require('./referenzbestaetigung')
          .stand(await projektreferenzen.liste(db, e.id)),
        verfuegbarkeit: avail ? {
          status: avail.status,
          ab_datum: avail.ab_datum,
          auslastung_prozent: avail.auslastung_prozent,
        } : null,
      }),
      satz_experte_cent: einkauf,
      satz_kunde_cent: satzMitAufschlag(einkauf, prozent),
      satz_hinweis: hinweis,
      sortierung: i,
    });
    i += 1;
  }

  const fertig = await db('vorlagen').where({ id: vorlage.id }).first();
  // Die Hinweise gehören an den Aufrufer, nicht in die Datenbank: Sie sind
  // eine Meldung an den Menschen, kein Zustand der Vorlage.
  fertig.hinweise = hinweise;
  return fertig;
}

/**
 * Was neben dem Tagessatz gilt.
 *
 * Aus der Rückmeldung des Kandidaten gelesen, sonst aus dem Profil. Drei
 * Abmachungen, die vorkommen und sich unterscheiden: zzgl. Reisekosten,
 * inkl. Reisekosten, Anfahrt pauschal. In ein Häkchen passt das nicht.
 */
function spesenHinweis(notiz, regel) {
  const t = String(notiz || '').toLowerCase();
  if (/\binkl(usive)?\.?\s*(reise|spesen|fahrt)/.test(t)) return 'inkl. Reisekosten';
  if (/\b(zzgl|zuz[üu]glich|plus)\.?\s*(reise|spesen|fahrt|anfahrt)/.test(t)) return 'zzgl. Reisekosten';
  if (/\breisekosten\b|\bspesen\b|\banfahrt\b/.test(t)) return 'zzgl. Reisekosten';
  return regel || null;
}

/** Eine Vorlage mit allem, was der Empfänger sehen darf. */
async function fuerEmpfaenger(db, vorlage) {
  const projekt = await db('projects').where({ id: vorlage.project_id }).first();
  const positionen = await db('vorlage_positionen').where({ vorlage_id: vorlage.id }).orderBy('sortierung');

  return {
    projekt: {
      name: projekt.name,
      beschreibung: projekt.beschreibung,
      ort: projekt.ort,
      arbeitsmodell: projekt.arbeitsmodell,
      start: projekt.start,
      dauer: projekt.dauer,
      auslastung: projekt.auslastung,
    },
    anschreiben: vorlage.anschreiben,
    gueltig_bis: vorlage.gueltig_bis,
    profile: positionen.map((p) => {
      const j = typeof p.profil_json === 'string' ? JSON.parse(p.profil_json || '{}') : (p.profil_json || {});
      return {
        id: p.id,
        kennung: p.kennung,
        rolle: j.rolle,
        kurzprofil: p.kurzprofil,
        fitting: p.fitting,
        schwerpunkte: j.schwerpunkte || [],
        treffer: j.treffer || [],
        luecken: j.luecken || [],
        // v1.57.0: Was er schon gemacht hat. Steht hier so, wie es beim
        // Bauen der Vorlage festgehalten wurde — ohne Klarnamen des
        // damaligen Auftraggebers und ohne Volumen in Euro.
        referenzen: j.referenzen || [],
        referenz_stand: j.referenz_stand || null,
        verfuegbarkeit: j.verfuegbarkeit || null,
        // Nur der Verkaufssatz. Was der Experte nimmt, geht den Empfänger nichts an.
        tagessatz_cent: p.satz_kunde_cent,
        satz_hinweis: p.satz_hinweis,
        reaktion: p.reaktion,
      };
    }),
  };
}

module.exports = {
  STANDARD_AUFSCHLAG, SATZ_MIN_EUR, SATZ_MAX_EUR, satzPlausibel, spesenHinweis,
  kennungFuer, aufschlagFuer, satzMitAufschlag, satzVon,
  deckung, baueFitting, baue, fuerEmpfaenger, must, nice, FITTING_PROMPT,
};
