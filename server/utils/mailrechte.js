/**
 * v1.61.0 — Die Links in der Fußzeile jeder Mail.
 *
 * Vier Dinge, die ein Empfänger ohne Anmeldung erreichen können muss:
 *
 *   Profil pflegen   der häufigste Fall, und bisher der umständlichste
 *   Abmelden         keine Rundmails mehr
 *   Löschen          raus aus dem Netzwerk, mit Rückfrage
 *   phalanx.de       weil eine Mail ohne Weg zur Firma seltsam ist
 *
 * Alle laufen über denselben dauerhaften Schlüssel je Person. Dauerhaft,
 * weil die Links auch in einer alten Mail noch gehen müssen: Wer sich
 * abmelden will, sucht die Mail, die er gerade findet, nicht die neueste.
 *
 * Der Schlüssel ist 48 Hexzeichen, also 192 Bit. Raten ist aussichtslos,
 * und mehr als die eigene Abmeldung kann man damit ohnehin nicht tun.
 */
const crypto = require('crypto');

const PHALANX_WEB = 'https://phalanx.de';

/** Die Basis für Links, dieselbe Regel wie in den Mailvorlagen. */
const APP_URL = () => process.env.APP_URL
  || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : 'http://localhost:5173');

/**
 * Den Schlüssel holen und notfalls anlegen.
 *
 * Nachträglich angelegte Experten haben keinen aus der Migration. Ihn
 * beim ersten Bedarf zu erzeugen ist robuster, als sich darauf zu
 * verlassen, dass jede Anlagestelle daran denkt.
 */
async function schluessel(db, expert) {
  if (expert.mail_schluessel) return expert.mail_schluessel;
  const neu = crypto.randomBytes(24).toString('hex');
  await db('experts').where({ id: expert.id }).update({ mail_schluessel: neu });
  return neu;
}

/** Die vier Adressen für eine Person. */
async function links(db, expert) {
  if (!expert) return null;
  const k = await schluessel(db, expert);
  const basis = APP_URL();
  return {
    profil: `${basis}/mein-profil?k=${k}`,
    abmelden: `${basis}/abmelden?k=${k}`,
    loeschen: `${basis}/abmelden?k=${k}&loeschen=1`,
    webseite: PHALANX_WEB,
  };
}

/**
 * Die Fußzeile mit den Links.
 *
 * Reihenfolge nach Häufigkeit: Pflegen steht zuerst, weil es der Grund
 * ist, aus dem die meisten überhaupt klicken. Abmelden steht da, wo man
 * es sucht, am Ende, und es ist nicht versteckt: Eine Abmeldung, die man
 * nicht findet, wird zur Spam-Meldung, und die kostet die Zustellbarkeit
 * für alle anderen mit.
 */
function fusszeile(l, { GRAU = '#5a6472', profilImBlock = false } = {}) {
  const stil = `color:${GRAU};text-decoration:underline;`;
  // Steht der Pflegeknopf schon groß über der Fußzeile, wäre der Link
  // hier eine zweite Aufforderung in derselben Mail. Dann nur die Wege,
  // die sonst nirgends stehen.
  const profil = profilImBlock ? '' : `
    <a href="${l.profil}" style="${stil}">Profil pflegen</a>
    &nbsp;&middot;&nbsp;`;
  const zeile1 = l ? `${profil}
    <a href="${l.webseite}" style="${stil}">phalanx.de</a>
    &nbsp;&middot;&nbsp;
    <a href="${l.abmelden}" style="${stil}">Keine Rundmails mehr</a>
    &nbsp;&middot;&nbsp;
    <a href="${l.loeschen}" style="${stil}">Aus dem Netzwerk austragen</a>
    <br /><br />` : '';

  return `${zeile1}
    Phalanx GmbH &middot; Helene-Lange-Stra&szlig;e 28 &middot; 91056 Erlangen<br />
    Gesch&auml;ftsf&uuml;hrer: Dr. Christian Neusser &middot; Amtsgericht F&uuml;rth HRB 14306`;
}

/**
 * Der List-Unsubscribe-Kopf.
 *
 * Gmail und Outlook zeigen daraufhin ihren eigenen Abmeldeknopf neben dem
 * Absender. Das klingt nach einem Nachteil, ist aber einer der stärksten
 * Hebel für Zustellbarkeit: Wer bequem abbestellen kann, meldet die Mail
 * nicht als Spam, und eine Spam-Meldung wiegt für die Reputation deutlich
 * schwerer als eine Abmeldung.
 *
 * `One-Click` dazu, weil Google und Yahoo es seit 2024 für Massenversand
 * verlangen.
 */
function unsubscribeKopf(l) {
  if (!l) return {};
  return {
    'List-Unsubscribe': `<${l.abmelden}&auto=1>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };
}

/** Wer darf welche Mail bekommen? */
function darfMail(expert, art) {
  if (!expert) return true;
  if (expert.alle_mails_abgemeldet_am) return false;
  if (art === 'rundmail' && expert.rundmail_abgemeldet_am) return false;
  return true;
}

module.exports = { PHALANX_WEB, APP_URL, schluessel, links, fusszeile, unsubscribeKopf, darfMail };
