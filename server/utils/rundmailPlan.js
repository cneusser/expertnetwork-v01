/**
 * v1.54.0 — Geplante Rundmails verschicken.
 *
 * Die Regeln, nach denen hier etwas hinausgeht, sind absichtlich eng. Eine
 * Rundmail erreicht hunderte Menschen auf einmal und lässt sich nicht
 * zurückholen; das ist die eine Stelle im System, an der ein Fehler nicht
 * durch Nacharbeit zu heilen ist.
 *
 *   - Nur freigegebene Pläne gehen raus. Ein Entwurf bleibt liegen, auch
 *     wenn sein Zeitpunkt längst vorbei ist.
 *   - Nur mit aktiver Einwilligung. Dieselbe Schranke wie beim Sofortversand.
 *   - In Portionen, und der Stand wird mitgeschrieben. Bricht der Lauf in
 *     der Mitte ab — Neustart, Zeitüberschreitung beim Mailanbieter —, macht
 *     der nächste dort weiter und schreibt niemanden zweimal an.
 *   - Ein Plan, dessen Zeitpunkt lange vorbei ist, geht gar nicht mehr raus.
 *     Eine Ankündigung "ab Montag", die am Donnerstag ankommt, weil ein
 *     Dienst drei Tage stand, ist schlimmer als keine.
 */
const { getMailProvider } = require('../providers/mail');
const { render } = require('./mailTemplates');

/** Wie viele Mails je Durchgang. Mehr bringt nichts, der Job läuft oft genug. */
const PORTION = 50;

/**
 * Wie lange nach dem geplanten Zeitpunkt noch verschickt wird.
 *
 * Sechs Stunden: Ein kurzer Ausfall soll die Mail nicht verhindern, ein
 * langer sie nicht zur Unzeit zustellen. Wer um 9 verschicken wollte und es
 * wird 11, ist in Ordnung. Wird es der nächste Morgen, nicht mehr.
 */
const VERFALL_STUNDEN = 6;

/**
 * Die Empfänger eines Segments.
 *
 * Nach ID sortiert und ab einer Marke, damit der Versand in Portionen
 * fortsetzbar ist. Ohne feste Reihenfolge wäre "wo war ich stehengeblieben"
 * nicht beantwortbar.
 */
async function empfaenger(db, tenantId, segment, abId = 0) {
  let q = db('experts').where({ tenant_id: tenantId })
    .whereNotNull('email').whereNotNull('user_id')
    .where('id', '>', abId);
  if (segment && segment !== 'alle') q = q.where({ status: segment });
  const experten = await q.orderBy('id');

  // Die Einwilligung ist die Schranke, nicht der Status. Eine Abfrage für
  // alle statt eine je Person: 780 Einzelabfragen in einer Schleife haben
  // mir in der Expertenliste schon einmal die Seite lahmgelegt.
  const ids = experten.map((e) => e.user_id);
  if (!ids.length) return [];
  const erlaubt = new Set(await db('consents')
    .whereIn('user_id', ids).andWhere({ zweck: 'talentpool' })
    .whereNull('revoked_at').where('expires_at', '>', db.fn.now())
    .pluck('user_id'));

  /*
   * v1.61.0 — Wer abbestellt hat, bekommt nichts.
   *
   * Die Einwilligung ist die rechtliche Schranke, die Abmeldung die
   * persönliche. Beide zählen, und die persönliche wiegt schwerer: Wer
   * trotz Abmeldung Post bekommt, meldet die nächste Mail als Spam, und
   * das kostet die Zustellbarkeit für alle anderen mit.
   */
  const { darfMail } = require('./mailrechte');
  return experten.filter((e) => erlaubt.has(e.user_id) && darfMail(e, 'rundmail'));
}

/** Zählt, ohne zu verschicken. Für die Vorschau vor der Freigabe. */
async function anzahl(db, tenantId, segment) {
  return (await empfaenger(db, tenantId, segment)).length;
}

/**
 * Einen fälligen Plan ein Stück weiterschicken.
 *
 * Gibt zurück, was passiert ist, damit der Job es protokollieren kann und
 * ein Test es prüfen kann, ohne in die Mailbox zu schauen.
 */
async function verschickePortion(db, plan) {
  const offen = await empfaenger(db, plan.tenant_id, plan.segment, plan.letzte_expert_id);
  const dran = offen.slice(0, PORTION);

  if (!dran.length) {
    await db('rundmail_plan').where({ id: plan.id }).update({
      status: 'versendet', versand_fertig_am: new Date(),
    });
    return { fertig: true, gesendet: 0 };
  }

  if (!plan.versand_begonnen_am) {
    await db('rundmail_plan').where({ id: plan.id }).update({ versand_begonnen_am: new Date() });
  }

  const fehler = JSON.parse(plan.fehler_json || '[]');
  let gesendet = 0;
  let letzte = plan.letzte_expert_id;

  const { links, unsubscribeKopf } = require('./mailrechte');

  for (const e of dran) {
    // Je Empfänger eigene Links: Sie tragen seinen Schlüssel.
    const mailLinks = await links(db, e);
    const msg = render(
      { subject: plan.betreff, body_text: plan.body_text },
      { vorname: e.vorname, nachname: e.nachname, mailLinks },
    );
    try {
      await getMailProvider().send(
        { to: e.email, ...msg, headers: unsubscribeKopf(mailLinks) },
        { tenantId: plan.tenant_id, templateKey: 'rundmail' },
      );
      gesendet++;
    } catch (err) {
      // Eine kaputte Adresse hält den Rest nicht auf. Sie steht hinterher da.
      fehler.push(`${e.email}: ${err.message}`);
    }
    // Die Marke zieht auch bei einem Fehler mit: Sonst hängt der Lauf an
    // derselben Adresse fest und schreibt alle davor immer wieder an.
    letzte = e.id;
  }

  const restDanach = offen.length - dran.length;
  await db('rundmail_plan').where({ id: plan.id }).update({
    gesendet: plan.gesendet + gesendet,
    letzte_expert_id: letzte,
    fehler_json: fehler.length ? JSON.stringify(fehler.slice(0, 200)) : null,
    ...(restDanach <= 0 ? { status: 'versendet', versand_fertig_am: new Date() } : {}),
  });

  return { fertig: restDanach <= 0, gesendet, fehler: fehler.length };
}

/**
 * Der Lauf: Welche Pläne sind dran?
 *
 * Nur freigegebene, nur fällige, und nur solche, deren Zeitpunkt nicht
 * hoffnungslos vorbei ist.
 */
async function laufeGeplante(db, jetzt = new Date()) {
  const verfall = new Date(jetzt.getTime() - VERFALL_STUNDEN * 3600 * 1000);

  const faellig = await db('rundmail_plan')
    .where({ status: 'freigegeben' })
    .andWhere('geplant_fuer', '<=', jetzt)
    .orderBy('geplant_fuer');

  let gesendet = 0; let laeufe = 0; let verfallen = 0;
  for (const plan of faellig) {
    // Ein Lauf, der schon begonnen hat, läuft zu Ende — auch wenn der
    // Verfall inzwischen greift. Die halbe Liste hat die Mail schon.
    if (new Date(plan.geplant_fuer) < verfall && !plan.versand_begonnen_am) {
      await db('rundmail_plan').where({ id: plan.id }).update({
        status: 'abgebrochen',
        fehler_json: JSON.stringify([`Zeitpunkt um mehr als ${VERFALL_STUNDEN} Stunden verpasst, nicht verschickt.`]),
      });
      verfallen++;
      continue;
    }
    const r = await verschickePortion(db, plan);
    gesendet += r.gesendet;
    laeufe++;
  }
  return { laeufe, gesendet, verfallen };
}

module.exports = {
  PORTION, VERFALL_STUNDEN, empfaenger, anzahl, verschickePortion, laufeGeplante,
};
