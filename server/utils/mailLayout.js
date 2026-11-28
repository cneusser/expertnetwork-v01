/**
 * v1.61.0 — Das Maillayout im Phalanx-Design.
 *
 * Das Design-System aus v1.34.0 (Navy, Gold, Papier, Georgia für
 * Überschriften) kam in der Oberfläche an, in den Mails nie. Dort stand
 * weiter Arial auf dem alten Blau #0f2a4a. Jede Mail, die das Haus
 * verlässt, sah damit aus wie von einem anderen Absender.
 *
 * ---------------------------------------------------------------------------
 * Warum das hier aussieht wie aus dem Jahr 2003
 *
 * Tabellen statt Flexbox, Inline-Styles statt Klassen, feste Breiten. Das
 * ist kein Versehen. Outlook rendert HTML mit der Word-Engine: kein
 * Flexbox, kein Grid, kein `max-width`, teilweise nicht einmal
 * `background` auf einem `div`. Was in jedem Browser funktioniert, zerfällt
 * dort in eine Spalte linksbündigen Text.
 *
 * Dieselbe Mail landet bei Interim-Managern in Outlook, bei Beratern in
 * Gmail und auf dem iPhone. Sie muss überall gleich aussehen, und der
 * kleinste gemeinsame Nenner ist eine Tabelle mit Inline-Styles.
 *
 * Was deshalb bewusst fehlt:
 *   - Webfonts. Georgia ist auf jedem System da, eine geladene Schrift
 *     nicht. Eine Mail, die auf eine Schriftdatei wartet, zeigt erstmal
 *     nichts.
 *   - Hintergrundbilder, Verläufe, Schatten. Outlook ignoriert sie, und
 *     was nur in der Hälfte der Postfächer wirkt, ist keine Gestaltung.
 *
 * ---------------------------------------------------------------------------
 * Das Logo ist das Logo
 *
 * Die erste Fassung hatte "PHALANX" in Georgia gesetzt, mit einem
 * Goldstrich darunter. Das war bequem, weil ein Textlogo nie blockiert
 * wird, und es war falsch. In components/Logo.jsx steht der Satz, der das
 * entscheidet: Ein Logo zeichnet man nicht nach, man verwendet es.
 *
 * Also die echte Datei, dieselbe wie in der Oberfläche und auf phalanx.de.
 * Der Preis ist bekannt: Viele Postfächer laden Bilder erst auf Klick. Der
 * Alt-Text trägt dann die Marke, und die Goldlinie darunter steht auch
 * ohne Bild. Eine nachgebaute Wortmarke wäre der schlechtere Preis, denn
 * sie ist auch dann falsch, wenn sie geladen wird.
 *
 * Das Logo sitzt auf hellem Grund, nicht auf Navy. Die Wortmarke ist
 * anthrazit und auf dunklem Grund nicht lesbar; umfärben darf man sie
 * nicht. phalanx.de löst es genauso: dunkle Seite, heller Kopfbereich.
 */

/* Das Design-System, in Mailform. Dieselben Werte wie in styles.css. */
const NAVY = '#142536';
const GOLD = '#c9a96e';
const PAPIER = '#f7f5f0';
const TEXT = '#1f2d3d';
const GRAU = '#5a6472';
const LINIE = '#e3e6ea';

const SERIF = "Georgia,'Times New Roman',Times,serif";

/*
 * Die Adresse des Logos. Dieselbe Datei, die die Oberfläche ausliefert,
 * damit es nur eine gibt: Wird das Logo ausgetauscht, ändern sich Seite
 * und Mail gemeinsam.
 */
/*
 * Der Rückfall auf die feste Adresse ist wichtig und nicht bloß Kosmetik:
 * Ohne ihn stand im Bildverweis `/phalanx-logo.png` ohne Gastgeber. Im
 * Browser einer Vorschau ist das ein leerer Rahmen, in einer Mail ein
 * kaputtes Bild — ein Mailprogramm hat keine Seite, gegen die es einen
 * relativen Pfad auflösen könnte. Genau so war der Kopf kaputt.
 */
const LOGO_HOST = 'https://experts.phalanx.de';
const LOGO_URL = () => {
  const basis = process.env.APP_URL
    || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : LOGO_HOST);
  return `${basis}/phalanx-logo.png`;
};
const SANS = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";

/*
 * Typografie, wie im Haus vorgegeben: 12 Punkt, Zeilenabstand 1,15,
 * Blocksatz.
 *
 * 12pt sind in HTML 16px. Punkt direkt zu schreiben geht auch, aber
 * Outlook rechnet Punkt anders um als der Rest, und dann steht die Mail
 * dort eine Spur größer als überall sonst.
 *
 * Zum Blocksatz eine Anmerkung, die hier hingehört, weil sie sonst
 * niemand mehr findet: In einer 600 Pixel breiten Spalte erzeugt
 * Blocksatz Löcher zwischen den Wörtern, und zwar umso mehr, je länger
 * die deutschen Wörter sind. `hyphens:auto` fängt das ab, aber nur in
 * Apple Mail und neueren Gmail-Fassungen; Outlook trennt nicht und zieht
 * stattdessen die Wortzwischenräume auseinander. Deshalb steht die
 * Trennung hier mit drei Schreibweisen, und deshalb ist der Text in der
 * Spalte eher schmal gesetzt.
 */
const GROESSE = '16px';  // 12pt
const ZEILE = '1.15';

/**
 * Die Vorschauzeile.
 *
 * Das ist der Text, den Gmail und Apple Mail neben dem Betreff anzeigen.
 * Ohne ihn nehmen sie den Anfang des Mailtexts, und das ist meistens
 * "Hallo Christian," — eine verschenkte Zeile in jeder Liste, in der die
 * Mail auftaucht.
 *
 * Die Füllzeichen danach verhindern, dass der Anfang des Haupttexts
 * angehängt wird. Ein alter Trick, aber er funktioniert noch.
 */
const vorschau = (text) => (text ? `
  <div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${PAPIER};opacity:0;">
    ${text}${'&#847;&zwnj;&nbsp;'.repeat(60)}
  </div>` : '');

/**
 * Der Rahmen um jeden Mailinhalt.
 *
 * `vorschauText` ist optional, sollte aber gesetzt sein: Es ist die
 * billigste Verbesserung, die eine Mail haben kann.
 */
/**
 * Der Aufruf zum Pflegen, als eigener Block über der Fußzeile.
 *
 * Das Netzwerk ist nur so viel wert wie die Aktualität der Profile. Ein
 * Link in der Fußzeile zwischen drei anderen Links wird nicht geklickt;
 * er steht dort, wo man Kleingedrucktes erwartet, und wird entsprechend
 * gelesen. Deshalb bekommt das Pflegen eine eigene Fläche mit eigener
 * Überschrift und einem Knopf in Navy, und die Fußzeile behält nur noch
 * die Pflichtwege: abmelden, austragen, phalanx.de.
 *
 * Der Knopf steht am Ende, nicht am Anfang: Wer die Mail gelesen hat,
 * weiß, warum er klicken soll. Oben wäre er eine Aufforderung ohne Grund.
 */
function profilAufruf(url) {
  return `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"
  style="margin:30px 0 4px;background:${PAPIER};border:1px solid ${LINIE};">
  <tr>
    <td style="padding:24px 24px 20px;" align="center">
      <div style="font-family:${SERIF};font-size:19px;line-height:1.3;color:${NAVY};font-weight:700;">
        Ist Ihr Profil noch aktuell?
      </div>
      <div style="font-family:${SANS};font-size:${GROESSE};line-height:1.45;color:${TEXT};padding:10px 0 4px;">
        Verf&uuml;gbarkeit, Tagessatz, neue Mandate: Sie kommen ohne Anmeldung
        direkt in Ihr Profil. Zwei Minuten gen&uuml;gen.
      </div>
      ${button(url, 'Profil jetzt pflegen', { zentriert: true })}
    </td>
  </tr>
</table>`;
}

function layout(inner, { vorschauText = null, fusszeile = null, aktion = null } = {}) {
  return `<!DOCTYPE html>
<html lang="de" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta name="x-apple-disable-message-reformatting" />
<meta name="color-scheme" content="light only" />
<meta name="supported-color-schemes" content="light only" />
<title>Phalanx</title>
<!--[if mso]>
<style>body,table,td{font-family:Arial,Helvetica,sans-serif !important;}</style>
<![endif]-->
</head>
<body style="margin:0;padding:0;background:${PAPIER};-webkit-text-size-adjust:100%;">
${vorschau(vorschauText)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${PAPIER};">
  <tr>
    <td align="center" style="padding:28px 12px;">

      <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"
        style="width:600px;max-width:600px;background:#ffffff;border:1px solid ${LINIE};">

        <!-- Kopf: das Logo auf hellem Grund, ohne Zusatz, darunter die Goldlinie -->
        <tr>
          <td style="padding:30px 32px 0;">
            <img src="${LOGO_URL()}" alt="Phalanx" width="140" height="116"
              style="display:block;width:140px;max-width:140px;height:116px;border:0;outline:none;text-decoration:none;" />
          </td>
        </tr>
        <tr>
          <td style="padding:18px 32px 0;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td style="width:42px;border-top:2px solid ${GOLD};font-size:0;line-height:0;">&nbsp;</td>
              </tr>
            </table>
          </td>
        </tr>

        <tr>
          <td style="padding:26px 32px;font-family:${SANS};font-size:${GROESSE};
            line-height:${ZEILE};color:${TEXT};text-align:left;">
            ${inner}
            ${aktion || ''}
          </td>
        </tr>

        <tr>
          <td style="padding:0 32px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr><td style="border-top:1px solid ${LINIE};font-size:0;line-height:0;">&nbsp;</td></tr>
            </table>
          </td>
        </tr>

        <tr>
          <td style="padding:18px 32px 26px;font-family:${SANS};font-size:11.5px;line-height:1.6;color:${GRAU};">
            ${fusszeile || `
              Phalanx GmbH &middot; Helene-Lange-Stra&szlig;e 28 &middot; 91056 Erlangen<br />
              Gesch&auml;ftsf&uuml;hrer: Dr. Christian Neusser &middot; Amtsgericht F&uuml;rth HRB 14306
            `}
          </td>
        </tr>
      </table>

    </td>
  </tr>
</table>
</body>
</html>`;
}

/**
 * Der Knopf.
 *
 * Die VML-Fassung dazwischen ist für Outlook: Dort hat ein `a` mit
 * Hintergrund keine Fläche, sondern nur farbigen Text. Ohne das VML sieht
 * ein Empfänger in Outlook keinen Knopf, sondern einen blauen Satz, und
 * klickt entsprechend seltener.
 */
function button(href, label, { zentriert = false } = {}) {
  return `
<table role="presentation" cellpadding="0" cellspacing="0" border="0"
  ${zentriert ? 'align="center"' : ''} style="margin:18px ${zentriert ? 'auto' : '0'};">
  <tr>
    <td>
      <!--[if mso]>
      <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word"
        href="${href}" style="height:44px;v-text-anchor:middle;width:280px;" arcsize="12%" strokecolor="${NAVY}" fillcolor="${NAVY}">
        <w:anchorlock/>
        <center style="color:${PAPIER};font-family:Arial,sans-serif;font-size:15px;font-weight:bold;">${label}</center>
      </v:roundrect>
      <![endif]-->
      <!--[if !mso]><!-- -->
      <a href="${href}" style="display:inline-block;background:${NAVY};color:${PAPIER};
        font-family:${SANS};font-size:15px;font-weight:600;text-decoration:none;
        padding:13px 28px;border-radius:5px;border:1px solid ${NAVY};">${label}</a>
      <!--<![endif]-->
    </td>
  </tr>
</table>`;
}

/** Eine Zwischenüberschrift, in Georgia wie in der Oberfläche. */
const ueberschrift = (text) => `
<h2 style="font-family:${SERIF};font-size:18px;line-height:1.3;color:${NAVY};
  font-weight:700;margin:26px 0 8px;text-align:left;">${text}</h2>`;

/**
 * Ein hervorgehobener Kasten.
 *
 * Der Goldstreifen links statt eines farbigen Hintergrunds: Letzterer
 * macht in Outlook und im Dunkelmodus Ärger, der Streifen nicht.
 */
const kasten = (inhalt) => `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:20px 0;">
  <tr>
    <td style="border-left:3px solid ${GOLD};padding:4px 0 4px 16px;
      font-family:${SANS};font-size:${GROESSE};line-height:${ZEILE};color:${TEXT};">
      ${inhalt}
    </td>
  </tr>
</table>`;

module.exports = { layout, button, profilAufruf, ueberschrift, kasten, LOGO_URL, NAVY, GOLD, PAPIER, TEXT, GRAU, LINIE, SERIF, SANS };
