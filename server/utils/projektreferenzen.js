/**
 * v1.57.0 — Projektreferenzen: lesen, schreiben, erkennen.
 *
 * Der interessanteste Teil hier ist nicht das Speichern, sondern die
 * Erkennung: Welche der vorhandenen Karrierestationen sind in Wahrheit
 * Mandate? Bei Christian selbst stehen in der Liste nebeneinander
 * "Sparkasse Erlangen, Kunden- und Firmenkundenbetreuer" (Anstellung) und
 * "Riedel Glassworks, Interims CFO" (Mandat). Das eine gehört in den
 * Werdegang, das andere ins Schaufenster.
 *
 * Geraten wird nicht. Die Erkennung schlägt vor, übernommen wird auf Klick.
 * Eine Automatik, die vierzig Einträge umsortiert und bei dreien danebenliegt,
 * kostet mehr Zeit als sie spart — und das Vertrauen gleich mit.
 */

/**
 * Wörter, die ein Mandat eindeutig machen.
 *
 * Auf die Rolle bezogen, nicht auf die Firma: "Interim" im Firmennamen
 * ("FATH Interim GmbH") sagt nichts über die Art der Tätigkeit.
 */
const MANDATSWORTE = [
  'interim', 'interims', 'cro', 'chief restructuring',
  'mandat', 'freiberuf', 'freelance',
  'selbstständig', 'selbststaendig', 'selbstaendig',
];

/**
 * Wörter, die ein Mandat sein KÖNNEN, aber genauso gut eine Anstellung.
 *
 * Der Probelauf gegen eine echte Karriereliste hat mich hier korrigiert:
 * "Consultant bei KPMG" und "Senior Consultant bei Weissman & Cie." hatte
 * die erste Fassung als Mandate vorgeschlagen. Beides waren
 * Festanstellungen — Beratungen beschäftigen Consultants fest, das Wort
 * allein sagt gar nichts.
 *
 * Umgekehrt ist "Geschäftsführer" bei einer fremden Firma oft ein
 * Interim-Mandat und bei der eigenen die Selbständigkeit selbst.
 *
 * Diese Fälle werden nicht vorgeschlagen, sondern zur Durchsicht
 * angeboten. Der Unterschied ist wichtig: Eine Liste, die behauptet,
 * etwas zu wissen, und in zwei von sechs Fällen danebenliegt, wird nach
 * dem zweiten Mal nicht mehr gelesen.
 */
const UNKLARE_WORTE = [
  'consultant', 'berater', 'beraterin', 'advisor',
  'geschäftsführer', 'geschaeftsfuehrer', 'inhaber',
  'projektleiter', 'projektleitung', 'programmleit',
  'coach', 'trainer', 'partner',
];

/** Wörter, die klar gegen ein Mandat sprechen. */
const ANSTELLUNGSWORTE = [
  'angestellt', 'festanstellung', 'ausbildung', 'trainee', 'praktik',
  'werkstudent', 'volontär', 'volontariat', 'azubi',
];

/**
 * Firmenarten, bei denen eine Beraterrolle meistens eine Anstellung ist.
 *
 * Wer bei einer Beratung als Consultant arbeitet, ist angestellt — das
 * ist deren Geschäftsmodell. Das Signal reicht nicht für ein Nein, aber
 * es reicht, um aus "unklar" kein "wahrscheinlich" zu machen.
 */
const BERATUNGSHAEUSER = [
  'consulting', 'consultants', 'beratung', 'advisory', 'partners',
  'kpmg', 'pwc', 'deloitte', 'ey', 'ernst & young', 'mckinsey',
  'bcg', 'bain', 'roland berger', 'accenture', 'capgemini',
];

/**
 * Wie sieht dieser Eintrag aus: Mandat, unklar oder Anstellung?
 *
 * Drei Antworten statt zwei, und jede mit Begründung. Wer eine Prüfliste
 * durchgeht, will wissen warum — "Score 0,73" beantwortet das nicht, und
 * ein bloßes Ja auch nicht.
 */
function wirktWieMandat(step) {
  const rolle = String(step.rolle || '').toLowerCase();
  const firma = String(step.firma || '').toLowerCase();

  const dagegen = ANSTELLUNGSWORTE.filter((w) => `${rolle} ${firma}`.includes(w));
  if (dagegen.length) {
    return { einstufung: 'anstellung', vorschlag: false, grund: `klingt nach Anstellung ("${dagegen[0]}")` };
  }

  const sicher = MANDATSWORTE.filter((w) => rolle.includes(w));
  if (sicher.length) {
    return { einstufung: 'mandat', vorschlag: true, grund: `Rolle enthält "${sicher[0]}"` };
  }

  const unklar = UNKLARE_WORTE.filter((w) => rolle.includes(w));
  if (unklar.length) {
    const beratung = BERATUNGSHAEUSER.find((w) => firma.includes(w));
    return {
      einstufung: 'unklar',
      vorschlag: false,
      grund: beratung
        ? `"${unklar[0]}" bei einer Beratung — oft eine Anstellung`
        : `"${unklar[0]}" kann beides sein`,
    };
  }

  return { einstufung: 'anstellung', vorschlag: false, grund: null };
}

/**
 * Jahr oder Zeitraum aus dem Freitext der Karrierestation lesen.
 *
 * `career_steps.zeitraum` ist ein String in allen Schreibweisen, die
 * Menschen verwenden: "2017 – 2018", "2017-2018", "seit 2010", "2020".
 * Was sich nicht lesen lässt, bleibt leer — ein falsches Datum ist
 * schlechter als keines, weil danach sortiert wird.
 */
function zeitraumLesen(zeitraum) {
  const s = String(zeitraum || '');
  const jahre = s.match(/\b(19|20)\d{2}\b/g);
  if (!jahre || !jahre.length) return { von: null, bis: null };
  const von = `${jahre[0]}-01-01`;
  // "seit 2010" und "2010" haben beide nur ein Jahr, meinen aber
  // Verschiedenes. Ohne zweites Jahr bleibt das Ende offen; das ist die
  // mildere Annahme, denn sie behauptet kein Ende, das niemand genannt hat.
  const bis = jahre.length > 1 ? `${jahre[jahre.length - 1]}-12-31` : null;
  return { von, bis };
}

/**
 * Die Karrierestationen, die als Referenz in Frage kommen.
 *
 * Schon übernommene fallen raus, damit die Liste kürzer wird statt länger.
 */
async function vorschlaege(db, expertId) {
  const steps = await db('career_steps')
    .where({ expert_id: expertId })
    .whereNull('als_referenz_uebernommen_am')
    .orderBy('id');

  const aufbereitet = (v) => ({
    career_step_id: v.step.id,
    grund: v.grund,
    einstufung: v.einstufung,
    titel: v.step.rolle,
    rolle: v.step.rolle,
    auftraggeber: v.step.firma || null,
    ergebnis: v.step.ergebnis || null,
    ...zeitraumLesen(v.step.zeitraum),
  });

  const bewertet = steps.map((s) => ({ step: s, ...wirktWieMandat(s) }));
  return {
    // Eindeutig: "Interim CFO", "CRO". Die kann man durchwinken.
    sicher: bewertet.filter((v) => v.einstufung === 'mandat').map(aufbereitet),
    // Könnte beides sein. Angeboten, nicht behauptet.
    unklar: bewertet.filter((v) => v.einstufung === 'unklar').map(aufbereitet),
  };
}

/**
 * Eine Karrierestation in eine Referenz überführen.
 *
 * Die Station bleibt stehen und wird nur markiert. Wer sich vertut, soll
 * zurückkönnen, ohne dass etwas verloren ist.
 */
async function uebernehmen(db, { expertId, tenantId, careerStepId, felder = {} }) {
  const step = await db('career_steps')
    .where({ id: careerStepId, expert_id: expertId }).first();
  if (!step) return { ok: false, grund: 'nicht_gefunden' };
  if (step.als_referenz_uebernommen_am) return { ok: false, grund: 'schon_uebernommen' };

  const zeit = zeitraumLesen(step.zeitraum);
  const [ref] = await db('projektreferenzen').insert({
    tenant_id: tenantId,
    expert_id: expertId,
    titel: felder.titel || step.rolle,
    rolle: felder.rolle !== undefined ? felder.rolle : step.rolle,
    branche: felder.branche || null,
    auftraggeber_typ: felder.auftraggeber_typ || null,
    auftraggeber: felder.auftraggeber !== undefined ? felder.auftraggeber : (step.firma || null),
    von: felder.von || zeit.von,
    bis: felder.bis !== undefined ? felder.bis : zeit.bis,
    ergebnis: felder.ergebnis !== undefined ? felder.ergebnis : (step.ergebnis || null),
    quelle: 'uebernommen',
    aus_career_step: step.id,
  }).returning('*');

  await db('career_steps').where({ id: step.id })
    .update({ als_referenz_uebernommen_am: new Date() });

  return { ok: true, referenz: ref };
}

/** Die Referenzen einer Person, jüngste zuerst. */
async function liste(db, expertId) {
  return db('projektreferenzen')
    .where({ expert_id: expertId })
    .orderByRaw('coalesce(bis, von, created_at) desc nulls last')
    .orderBy('sortierung');
}

/**
 * Was davon in den Profilvorschlag darf.
 *
 * Ohne Klarnamen des Auftraggebers, ohne Volumen in Euro — beides kann
 * einen Kunden identifizieren, der nie zugestimmt hat, dass sein Name in
 * fremden Unterlagen auftaucht. Was bleibt, reicht: Was wurde gemacht, in
 * welcher Branche, wie lange, mit welchem Ergebnis.
 */
function fuerKunden(referenzen, grenze = 5) {
  return referenzen.slice(0, grenze).map((r) => ({
    titel: r.titel,
    rolle: r.rolle,
    branche: r.branche,
    auftraggeber: r.auftraggeber_typ || null, // nie der Klarname
    zeitraum: jahresSpanne(r),
    ergebnis: r.ergebnis,
    status: r.status,
  }));
}

/** "2024 bis 2025", "seit 2025", "2023" — wie ein Mensch es schriebe. */
function jahresSpanne(r) {
  const jahr = (d) => (d ? new Date(d).getFullYear() : null);
  const a = jahr(r.von); const b = jahr(r.bis);
  if (a && b) return a === b ? String(a) : `${a} bis ${b}`;
  if (a) return `seit ${a}`;
  if (b) return `bis ${b}`;
  return null;
}

/** Wie viele Jahre Erfahrung in einer Branche, aus den Referenzen gerechnet. */
function jahreInBranche(referenzen, branche) {
  const passend = referenzen.filter((r) =>
    String(r.branche || '').toLowerCase() === String(branche || '').toLowerCase());
  let monate = 0;
  for (const r of passend) {
    if (!r.von) continue;
    const von = new Date(r.von);
    const bis = r.bis ? new Date(r.bis) : new Date();
    monate += Math.max(0, (bis.getFullYear() - von.getFullYear()) * 12
      + (bis.getMonth() - von.getMonth()));
  }
  return Math.round((monate / 12) * 10) / 10;
}

module.exports = {
  MANDATSWORTE, UNKLARE_WORTE, BERATUNGSHAEUSER,
  wirktWieMandat, zeitraumLesen, vorschlaege, uebernehmen,
  liste, fuerKunden, jahresSpanne, jahreInBranche,
};
