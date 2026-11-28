/** Deutsche Mail-Templates. */
// Basis-URL für Links in Mails: APP_URL, sonst Railway-Domain (automatisch
// injiziert), sonst lokale Dev-URL. Ohne korrekte URL zeigen Verifizierungs-,
// Reset- und Bestätigungslinks ins Leere.
// v1.61.2: Die Regel steht in utils/appUrl.js. Der alte Rueckfall auf
// localhost war im Betrieb eine Falle, siehe dort.
const { appUrl: APP_URL } = require('../../utils/appUrl');

/*
 * v1.61.0 — Layout und Knopf kommen aus utils/mailLayout.
 *
 * Hier stand bis dahin eine eigene Fassung mit Arial auf dem alten Blau
 * #0f2a4a. Das Design-System aus v1.34.0 war in der Oberfläche längst da,
 * in den Mails nie angekommen — jede Mail sah aus wie von einem anderen
 * Absender. Zwei Layouts an zwei Stellen zu pflegen hätte genau dazu
 * wieder geführt.
 */
const { layout: basisLayout, button } = require('../../utils/mailLayout');

const layout = (inner) => basisLayout(inner, {
  fusszeile: 'Phalanx GmbH &middot; Helene-Lange-Stra&szlig;e 28 &middot; 91056 Erlangen<br />'
    + 'Diese E-Mail wurde automatisch versendet.',
});

function verificationMail(token) {
  const url = `${APP_URL()}/verify?token=${encodeURIComponent(token)}`;
  return {
    subject: 'Bitte bestätige deine E-Mail-Adresse',
    html: layout(`
      <p>Hallo,</p>
      <p>danke für deine Registrierung im Phalanx Expert Network. Ein Klick noch,
      dann ist deine E-Mail-Adresse bestätigt:</p>
      <p>${button(url, 'E-Mail-Adresse bestätigen')}</p>
      <p style="font-size:13px;color:#5a6472;">Der Link ist 7 Tage gültig. Wenn du dich nicht
      registriert hast, ignoriere diese Mail einfach.</p>`),
    text: `E-Mail-Adresse bestätigen: ${url}`,
  };
}

function passwordResetMail(token) {
  const url = `${APP_URL()}/reset-password?token=${encodeURIComponent(token)}`;
  return {
    subject: 'Passwort zurücksetzen',
    html: layout(`
      <p>Hallo,</p>
      <p>du möchtest dein Passwort zurücksetzen? Hier entlang:</p>
      <p>${button(url, 'Neues Passwort vergeben')}</p>
      <p style="font-size:13px;color:#5a6472;">Der Link ist 1 Stunde gültig. Wenn du das nicht
      warst, kannst du diese Mail ignorieren, dein Passwort bleibt unverändert.</p>`),
    text: `Passwort zurücksetzen: ${url}`,
  };
}

/**
 * v1.53.0 — Die Mail sagt jetzt selbst, wie oft sie kommt.
 *
 * Gregor schrieb: "Alle 14 Tage ist mir zu häufig … Kannst du das bei dir
 * umstellen, oder ändere ich das selbst in meinem Profil?" Beides stand
 * nirgends. Wer eine Mail als zu häufig empfindet und nicht sieht, wie er
 * das ändert, hat genau einen Hebel: abmelden.
 *
 * Also steht der Takt in der Mail, und der Weg zum Ändern führt auf
 * dieselbe Seite, auf der er ohnehin gerade bestätigt.
 */
function availabilityReminderMail(token, vorname, rhythmusTage = 56) {
  const url = `${APP_URL()}/verfuegbarkeit?token=${encodeURIComponent(token)}`;
  const wochen = Math.round(rhythmusTage / 7);
  return {
    subject: 'Bist du gerade verfügbar? Bitte kurz deine Verfügbarkeit bestätigen',
    html: layout(`
      <p>Hallo ${vorname},</p>
      <p>damit wir dich bei passenden Mandaten auf dem Zettel haben, bestätige bitte kurz
      deine aktuelle Verfügbarkeit. Ein Klick genügt, keine Anmeldung nötig:</p>
      <p>${button(url, 'Verfügbarkeit bestätigen')}</p>
      <p style="font-size:13px;color:#5a6472;">Der Link ist 7 Tage gültig. Ohne Rückmeldung
      erscheint dein Profil als "nicht bestätigt".</p>
      <p style="font-size:13px;color:#5a6472;">Wir fragen alle ${wochen} Wochen. Zu oft oder zu
      selten? Auf derselben Seite kannst du den Abstand auf 4, 8 oder 12 Wochen
      umstellen — ohne Anmeldung.</p>`),
    text: `Verfügbarkeit bestätigen: ${url}\n\nWir fragen alle ${wochen} Wochen. Den Abstand `
      + 'kannst du dort auf 4, 8 oder 12 Wochen umstellen.',
  };
}

function inviteMail(token, vorname) {
  const url = `${APP_URL()}/einladung?token=${encodeURIComponent(token)}`;
  return {
    subject: 'Dein Profil im Phalanx Expert Network',
    html: layout(`
      <p>Hallo ${vorname},</p>
      <p>wir haben auf Basis deiner Unterlagen ein Profil für dich im
      <strong>Phalanx Expert Network</strong> angelegt. Darüber informieren wir dich
      transparent, wie es Art. 13 und 14 der DSGVO verlangen.</p>
      <p>Über den folgenden Link erteilst du deine Einwilligung, vergibst ein Passwort
      und pflegst dein Profil danach selbst:</p>
      <p>${button(url, 'Zugang aktivieren')}</p>
      <p style="font-size:13px;color:#5a6472;">Der Link ist 14 Tage gültig. Keine Aufnahme
      gewünscht? Eine kurze Antwort genügt, dann löschen wir deine Daten umgehend.</p>`),
    text: `Zugang aktivieren: ${url}`,
  };
}

function reconsentMail(token, vorname, expiresAt) {
  const url = `${APP_URL()}/einladung?renew=1&token=${encodeURIComponent(token)}`;
  return {
    subject: 'Deine Einwilligung läuft bald ab',
    html: layout(`
      <p>Hallo ${vorname},</p>
      <p>deine Einwilligung zur Speicherung deines Profils im Phalanx Expert Network läuft am
      <strong>${new Date(expiresAt).toLocaleDateString('de-DE')}</strong> ab. Wenn du weiter
      für Mandate berücksichtigt werden möchtest, erneuere sie bitte hier:</p>
      <p>${button(url, 'Einwilligung erneuern')}</p>
      <p style="font-size:13px;color:#5a6472;">Ohne Erneuerung wird dein Profil nach Ablauf
      gesperrt und anschließend gelöscht bzw. anonymisiert.</p>`),
    text: `Einwilligung erneuern: ${url}`,
  };
}

/** v1.4.0 — Suchagent meldet neue Treffer (interne Mail an den Admin). */
function searchAgentMail(searchName, hits) {
  const url = `${APP_URL()}/suche`;
  const items = hits.map((h) =>
    `<li><strong>${h.vorname} ${h.nachname}</strong>${h.berufsbezeichnung ? ` (${h.berufsbezeichnung})` : ''}</li>`).join('');
  return {
    subject: `Suchagent "${searchName}": ${hits.length} neue${hits.length === 1 ? 'r Treffer' : ' Treffer'}`,
    html: layout(`
      <p>Hallo,</p>
      <p>dein Suchagent <strong>${searchName}</strong> hat neue passende Experten gefunden:</p>
      <ul>${items}</ul>
      <p>${button(url, 'Zur Suche')}</p>`),
    text: `Suchagent "${searchName}": ${hits.map((h) => `${h.vorname} ${h.nachname}`).join(', ')}`,
  };
}

module.exports = { APP_URL, verificationMail, passwordResetMail, availabilityReminderMail, inviteMail, reconsentMail, searchAgentMail };
