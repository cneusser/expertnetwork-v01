/**
 * v1.52.0 — Einem Kandidaten absagen.
 *
 * Es gibt zwei Wege, auf denen eine Absage entsteht:
 *
 *   1. Der Kunde lehnt ein Profil im Profilvorschlag ab (seit v1.49.0).
 *   2. Du stellst den Kandidaten in der Pipeline auf "abgelehnt".
 *
 * Weg 2 ist der häufigere und war bis hierher der stummere: Er änderte den
 * Stand, schickte aber nichts. Der Kandidat sah die Absage in seiner
 * Projektliste, bevor ihm jemand geschrieben hatte.
 *
 * Beide Wege laufen jetzt durch diese Datei. Nicht aus Ordnungsliebe,
 * sondern weil zwei Absagelogiken früher oder später auseinanderlaufen und
 * dann eine davon die ist, die niemand gepflegt hat.
 *
 * Drei Regeln, die für beide gelten:
 *
 *   - Nichts geht automatisch raus. Zwischen der Entscheidung und der
 *     Nachricht liegt oft ein Anruf, den du noch führst. Eine Absage, die
 *     du nicht kommen sahst, lässt sich nicht einsammeln.
 *   - Zweimal absagen geht nicht.
 *   - Ohne Mailadresse wird das gesagt, nicht geraten.
 */
const { getMailProvider } = require('../providers/mail');
const { getTemplate, render } = require('./mailTemplates');

/** Wie viele Zeichen du ergänzen darfst. Eine Absage ist kein Aufsatz. */
const ZUSATZ_MAX = 1000;

/**
 * Was an einer Absage noch offen ist.
 *
 * `faellig` heißt: Der Stand sagt "abgelehnt", der Kandidat weiß nichts.
 * Genau diese Lage soll nicht lange bestehen.
 */
function lage(zeile) {
  const verschickt = Boolean(zeile.absage_verschickt_am);
  return {
    faellig: !verschickt,
    verschickt_am: zeile.absage_verschickt_am || null,
    hat_mail: Boolean(zeile.email),
  };
}

/**
 * Den Text bauen, den der Kandidat bekommt.
 *
 * Getrennt vom Verschicken, damit die Oberfläche ihn vorher zeigen kann.
 * Eine Absage blind abzuschicken, ohne gesehen zu haben, was drinsteht,
 * würde ich selbst nicht wollen.
 */
async function textBauen(tenantId, { vorname, projektName, zusatz = null, vorlage = 'kandidat_absage_pipeline' }) {
  const tpl = await getTemplate(tenantId, vorlage);
  return render(tpl, {
    vorname: vorname || 'zusammen',
    projekt_titel: projektName || 'das Projekt',
    // Ohne Ergänzung bleibt es bei der kurzen Fassung, und das ist
    // meistens richtig. Ein Absatz, der nichts sagt, macht es nicht besser.
    zusatz: zusatz ? `${String(zusatz).slice(0, ZUSATZ_MAX)}\n\n` : '',
  });
}

/**
 * Die Absage an einer Bewerbung verschicken.
 *
 * Gibt `{ ok, grund }` zurück statt zu werfen, weil jeder Fehlschlag hier
 * eine Lage ist, die du erklärt bekommen sollst: keine Mailadresse, schon
 * draußen, falscher Stand.
 */
async function verschicke(db, { applicationId, tenantId, zusatz = null }) {
  const a = await db('applications as a')
    .join('experts as e', 'e.id', 'a.expert_id')
    .join('projects as pr', 'pr.id', 'a.project_id')
    .where('a.id', applicationId).andWhere('a.tenant_id', tenantId)
    .select('a.*', 'e.vorname', 'e.nachname', 'e.email', 'pr.name as projekt_name')
    .first();

  if (!a) return { ok: false, grund: 'nicht_gefunden' };
  if (a.status !== 'abgelehnt') return { ok: false, grund: 'kein_absagestand' };
  if (a.absage_verschickt_am) return { ok: false, grund: 'schon_draussen' };
  if (!a.email) return { ok: false, grund: 'keine_mail', person: `${a.vorname} ${a.nachname}` };

  const fertig = await textBauen(tenantId, {
    vorname: a.vorname, projektName: a.projekt_name, zusatz,
  });

  const mail = getMailProvider();
  await mail.send(
    { to: a.email, subject: fertig.subject, text: fertig.text, html: fertig.html },
    { tenantId, einzelkorrespondenz: true, art: 'kandidat_absage' },
  );

  const jetzt = new Date();
  await db('applications').where({ id: a.id }).update({
    absage_freigegeben_am: a.absage_freigegeben_am || jetzt,
    absage_verschickt_am: jetzt,
    absage_zusatz: zusatz ? String(zusatz).slice(0, ZUSATZ_MAX) : null,
    updated_at: jetzt,
  });

  return { ok: true, person: `${a.vorname} ${a.nachname}`, expertId: a.expert_id, projekt: a.projekt_name };
}

/**
 * Die Absage zurückhalten: Du sagst selbst ab, am Telefon oder im Termin.
 *
 * Wichtig genug für einen eigenen Weg. Ohne ihn stünde der Kandidat ewig
 * auf der Liste der offenen Absagen, obwohl die Sache längst besprochen
 * ist — und eine Liste, auf der Erledigtes steht, schaut man bald nicht
 * mehr an.
 */
async function selbstErledigt(db, { applicationId, tenantId }) {
  const a = await db('applications').where({ id: applicationId, tenant_id: tenantId }).first();
  if (!a) return { ok: false, grund: 'nicht_gefunden' };

  const jetzt = new Date();
  await db('applications').where({ id: a.id }).update({
    absage_freigegeben_am: jetzt, absage_verschickt_am: jetzt, updated_at: jetzt,
  });
  return { ok: true };
}

/**
 * Alle Absagen, die noch an Kandidaten hinausgehen müssen.
 *
 * Über alle Projekte hinweg, denn die Frage "wem muss ich noch absagen" hat
 * mit dem einzelnen Projekt nichts zu tun. Die älteste steht oben: Eine
 * Absage, die vier Tage liegt, ist schlimmer als eine von heute früh.
 */
async function offene(db, tenantId) {
  const zeilen = await db('applications as a')
    .join('experts as e', 'e.id', 'a.expert_id')
    .join('projects as pr', 'pr.id', 'a.project_id')
    .where('a.tenant_id', tenantId)
    .andWhere('a.status', 'abgelehnt')
    .whereNull('a.absage_verschickt_am')
    .select('a.id', 'a.stage_changed_at', 'e.id as expert_id', 'e.vorname', 'e.nachname', 'e.email',
      'pr.id as projekt_id', 'pr.name as projekt_name')
    .orderBy('a.stage_changed_at', 'asc');

  return zeilen.map((z) => ({
    ...z,
    hat_mail: Boolean(z.email),
    wartet_tage: z.stage_changed_at
      ? Math.floor((Date.now() - new Date(z.stage_changed_at)) / 86400000) : null,
  }));
}

module.exports = { ZUSATZ_MAX, lage, textBauen, verschicke, selbstErledigt, offene };
