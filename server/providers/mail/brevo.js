/**
 * Brevo-Implementierung des MailProvider-Interface (HTTP-API v3, kein SDK).
 * Env: BREVO_API_KEY, MAIL_FROM (z. B. "Phalanx Expert Network <noreply@phalanx.de>").
 * Analog zur Capitalmatch-Anbindung — gleicher Account/gleiche Domain nutzbar.
 */
function parseFrom() {
  const raw = process.env.MAIL_FROM || 'Phalanx Expert Network <noreply@phalanx.example>';
  const m = raw.match(/^(.*)<(.+)>$/);
  return m ? { name: m[1].trim(), email: m[2].trim() } : { name: 'Phalanx Expert Network', email: raw.trim() };
}

async function send({ to, subject, html, text, attachments, headers }) {
  if (!process.env.MAIL_FROM) {
    throw new Error(
      'MAIL_FROM ist nicht gesetzt. Format: "Phalanx Expert Network <adresse@verifizierte-domain>" — die Adresse muss in Brevo als Absender verifiziert sein.'
    );
  }
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': process.env.BREVO_API_KEY,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      sender: parseFrom(),
      to: [{ email: to }],
      ...(process.env.MAIL_REPLY_TO ? { replyTo: { email: process.env.MAIL_REPLY_TO } } : {}),
      subject,
      htmlContent: html,
      textContent: text,
      /*
       * v1.61.0: Eigene Kopfzeilen durchreichen, vor allem
       * List-Unsubscribe. Gmail und Outlook zeigen daraufhin ihren
       * eigenen Abmeldeknopf neben dem Absender. Ohne die Durchreichung
       * stünde der Knopf in der Mail, aber nicht der im Postfach, und
       * genau der entscheidet darüber, ob jemand abmeldet oder auf
       * "Spam" drückt.
       */
      ...(headers && Object.keys(headers).length ? { headers } : {}),
      // v1.23.0: Anhänge (Belege) als Base64, wie von der Brevo-API erwartet
      ...(attachments?.length
        ? { attachment: attachments.map((a) => ({ name: a.filename, content: Buffer.from(a.content).toString('base64') })) }
        : {}),
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Brevo-Fehler ${res.status}: ${body}`);
  }
  return res.json();
}

module.exports = { send };
