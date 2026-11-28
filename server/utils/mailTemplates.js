/**
 * v1.8.0 — Editierbare Mailvorlagen (DB überschreibt Standard).
 * Platzhalter: {{vorname}}, {{nachname}}, {{link}} — {{link}} wird im HTML
 * zum Phalanx-Button. Vorlagen sind bewusst schlicht und menschlich
 * formuliert (keine Gedankenstriche, keine Floskeln).
 */
const { db } = require('../db/knex');

const DEFAULTS = {
  einladung_neu: {
    name: 'Einladung an neue Experten',
    subject: 'Einladung ins Phalanx Expert Network',
    body_text: `Hallo {{vorname}},

wir bauen bei Phalanx ein eigenes Netzwerk aus Interim Managern und Experten auf. Bei passenden Mandaten greifen wir direkt darauf zu, ohne Umwege über große Vermittlerplattformen. Und dabei haben wir an dich gedacht.

So funktioniert es: Du legst einmal dein Profil an, pflegst Verfügbarkeit und Tagessatz selbst und entscheidest, was drinsteht. Passt ein Projekt zu dir, melden wir uns persönlich. Keine Newsletter, keine Massenmails.

{{link}}

Die Einrichtung dauert ungefähr fünf Minuten. Deine Daten sehen nur wir. Du kannst deine Einwilligung jederzeit widerrufen, dann löschen wir dein Profil wieder.

Kein Interesse? Dann ignoriere diese Mail einfach, der Link läuft nach 14 Tagen aus.

Herzliche Grüße
Christian`,
  },
  einladung_bestand: {
    name: 'Einladung zu bestehendem Profil (Art. 14 DSGVO)',
    subject: 'Dein Profil im Phalanx Expert Network',
    body_text: `Hallo {{vorname}},

aus unserer bisherigen Zusammenarbeit liegen uns Unterlagen von dir vor. Daraus haben wir ein Profil im Phalanx Expert Network angelegt, unserem eigenen Netzwerk für Interim Manager und Experten. Darüber informieren wir dich transparent, wie es Art. 13 und 14 der DSGVO verlangen.

Über den folgenden Link siehst du, was gespeichert ist. Dort erteilst du deine Einwilligung, vergibst ein Passwort und pflegst dein Profil danach selbst:

{{link}}

Der Link ist 14 Tage gültig. Willst du nicht ins Netzwerk? Eine kurze Antwort auf diese Mail genügt, dann löschen wir deine Daten umgehend.

Herzliche Grüße
Christian`,
  },
  einladung_neu_en: {
    name: 'Invitation to new experts (English)',
    subject: 'Invitation to the Phalanx Expert Network',
    body_text: `Hello {{vorname}} {{nachname}},

at Phalanx we are building our own network of interim managers and experts. When a suitable mandate comes up, we work with our network directly, without the detour through large brokering platforms. And you came to mind.

Here is how it works: You set up your profile once, keep your availability and daily rate up to date yourself, and decide what goes in. If a project fits, we contact you personally. No newsletters, no bulk mailings.

{{link}}

Setting things up takes about five minutes. Only we can see your data. You can withdraw your consent at any time, and we will delete your profile.

Not interested? Just ignore this email, the link expires after 14 days.

Best regards
Dr. Christian Neusser
Phalanx GmbH`,
  },
  einladung_bestand_en: {
    name: 'Invitation for existing profile (English, Art. 14 GDPR)',
    subject: 'Your profile in the Phalanx Expert Network',
    body_text: `Hello {{vorname}} {{nachname}},

from our past work together we have documents of yours on file. Based on these we have created a profile in the Phalanx Expert Network, our own network for interim managers and experts. We are informing you about this transparently, as required by Art. 13 and 14 GDPR.

The following link shows you what is stored. There you can give your consent, set a password and then maintain your profile yourself:

{{link}}

The link is valid for 14 days. If you do not wish to be part of the network, a short reply to this email is enough. We will then delete your data right away.

Best regards
Dr. Christian Neusser
Phalanx GmbH`,
  },
  einladung_bestand_nachfass: {
    name: 'Nachfass an Bestandskontakte (freundlich, vor Löschung)',
    subject: 'Kurze Frage zu deinem Profil im Phalanx Expert Network',
    body_text: `Hallo {{vorname}},

vor einiger Zeit haben wir dich in unser Expert Network eingeladen. Bisher kam keine Rückmeldung, und das ist völlig in Ordnung. Vielleicht war der Zeitpunkt schlecht, vielleicht ist die Mail untergegangen.

Deshalb fragen wir einmal freundlich nach: Willst du dabei sein? Die Einrichtung dauert fünf Minuten, du pflegst Profil und Verfügbarkeit selbst, und wir melden uns nur, wenn ein Mandat wirklich zu dir passt.

{{link}}

Wenn wir nichts von dir hören, löschen wir deine Daten in den nächsten Wochen wieder. Ganz ohne Nachteile, versprochen. Du kannst später jederzeit neu einsteigen.

Herzliche Grüße
Christian`,
  },
  einladung_erinnerung: {
    name: 'Erinnerung an offene Einladung',
    subject: 'Deine Einladung ins Phalanx Expert Network wartet noch',
    body_text: `Hallo {{vorname}},

unsere Einladung ins Phalanx Expert Network liegt noch bei dir. Kein Druck, aber wir wollten kurz erinnern: Fünf Minuten reichen, dann steht dein Profil.

{{link}}

Kein Interesse? Dann musst du nichts tun. Wir löschen deine Daten nach Ablauf der Frist automatisch und vollständig.

Herzliche Grüße
Christian`,
  },
  projekt_match: {
    name: 'Projekt-Match: neues passendes Projekt',
    subject: 'Ein Projekt, das zu dir passt: {{projekt}}',
    body_text: `Hallo {{vorname}},

wir haben ein neues Mandat im Netzwerk, und dein Profil passt gut darauf:

{{projekt}}
{{begruendung}}

Schau es dir an und bewirb dich mit einem Klick, wenn es für dich interessant ist:

{{link}}

Kein Interesse oder gerade ausgebucht? Einfach ignorieren, zu diesem Projekt kommt keine weitere Mail.

Herzliche Grüße
Christian`,
  },
  kundenbewertung: {
    name: 'Bitte um Kundenbewertung nach Projektende',
    subject: 'Wie zufrieden waren Sie mit {{experte}}?',
    body_text: `Guten Tag,

{{projekt}} ist abgeschlossen, und uns interessiert Ihre ehrliche Einschätzung: Wie zufrieden waren Sie mit {{experte}}?

Zwei Minuten reichen. Sterne vergeben, wenn Sie mögen ein Satz dazu, fertig:

{{link}}

Ihre Bewertung hilft uns, die Qualität im Netzwerk hoch zu halten. Der Link funktioniert genau einmal.

Herzliche Grüße
Dr. Christian Neusser
Phalanx GmbH`,
  },
  provider_digest: {
    name: 'Provider-Digest: neue und wieder verfuegbare Profile',
    subject: 'Neue Profile im Phalanx Expert Network',
    body_text: `Hallo,

kurzes Update aus dem Netzwerk. Diese Profile sind neu dabei oder wieder verfuegbar:

{{inhalt}}

Interesse an einem Profil? Ein Klick im Portal genuegt, wir melden uns dann persoenlich mit den Details:

{{link}}

Herzliche Gruesse
Christian`,
  },
  stammdaten_pflegen: {
    name: 'Bitte Stammdaten vervollständigen',
    subject: 'Kurz noch dein Profil vervollständigen?',
    body_text: `Hallo {{vorname}},

schön, dass du dich im Phalanx Expert Network angemeldet hast. Dein Profil ist schon angelegt, es fehlen aber noch ein paar Angaben, die wir für die Vermittlung brauchen.

Konkret geht es um:

Kurzprofil und Berufsbezeichnung, damit klar wird, wofür du stehst
Skills, mindestens fünf, danach sucht unsere Matching-Engine
Tagessatz und Verfügbarkeit, sonst können wir dich Kunden nicht anbieten
Lebenslauf als PDF, den brauchen wir für Shortlists

Hier geht es direkt zu deinem Profil:

{{link}}

Fünf Minuten reichen. Erst mit diesen Angaben nehmen wir dich in den Pool auf und melden uns bei passenden Mandaten. Ohne sie bleibt dein Profil leider außen vor, und das wäre schade.

Fragen? Einfach auf diese Mail antworten.

Herzliche Grüße
Christian`,
  },
  wiedervorlage: {
    name: 'Freundliche Wiedervorlage',
    subject: 'Kurze Erinnerung an dein Profil',
    body_text: `Hallo {{vorname}},

vor ein paar Tagen hatten wir dich gebeten, dein Profil zu vervollständigen. Bisher fehlen noch Angaben, deshalb melde ich mich kurz nochmal.

{{link}}

Wenn gerade der falsche Zeitpunkt ist oder du kein Interesse mehr hast, sag einfach kurz Bescheid. Dann löschen wir dein Profil wieder, ganz ohne Umstände.

Herzliche Grüße
Christian`,
  },
  datei_erneut_hochladen: {
    name: 'Bitte Datei erneut hochladen (nach Speicherpanne)',
    subject: 'Kleine Panne bei uns: bitte deinen Upload wiederholen',
    body_text: `Hallo {{vorname}},

kurze offene Info: Bei einem Update unserer Plattform sind hochgeladene Dateien verloren gegangen, darunter deine. Der Fehler lag bei uns, nicht bei dir, und er ist behoben.

Betroffen ist bei dir:

{{dateien}}

Magst du das nochmal hochladen? Es geht direkt in deinem Profil:

{{link}}

Tut mir leid für den Umstand. Ohne die Unterlagen können wir dich Kunden leider nicht vorschlagen, deshalb die Bitte.

Herzliche Grüße
Christian`,
  },
  profil_ergaenzen: {
    name: 'Willkommen, bitte Profil vervollständigen (nach Vorregistrierung)',
    subject: 'Willkommen im Netzwerk, {{vorname}}',
    body_text: `Hallo {{vorname}},

schön, dass du dabei bist. Dein Profil war bei uns schon vorbereitet, weil wir uns aus dem Netzwerk kennen. Deine Anmeldung haben wir damit zusammengeführt, du musst also nichts doppelt eintragen.

Damit wir dich bei passenden Mandaten vorschlagen können, fehlen noch drei Dinge:

Deine Schwerpunkte als Skills, dein Tagessatz und deine aktuelle Verfügbarkeit.

Hier geht es direkt in dein Profil:

{{link}}

Das dauert keine fünf Minuten. Danach melden wir uns nur noch, wenn wirklich etwas passt.

Herzliche Grüße
Christian`,
  },
  profil_check: {
    name: 'Quartalscheck: Profil noch aktuell?',
    subject: 'Kurze Frage: stimmt dein Profil noch?',
    body_text: `Hallo {{vorname}},

wir melden uns alle drei Monate kurz bei allen im Netzwerk, damit die Profile nicht veralten. Deshalb die eine Frage: Passt bei dir noch alles?

Interessant sind vor allem drei Dinge:

Deine Verfügbarkeit, dein Tagessatz und dein aktueller Lebenslauf.

Hier kommst du direkt in dein Profil:

{{link}}

Wenn sich nichts geändert hat, brauchst du nichts zu tun. Ein aktuelles Profil hilft aber sehr, weil wir dich bei passenden Mandaten nur vorschlagen können, wenn wir wissen, dass du verfügbar bist.

Herzliche Grüße
Christian`,
  },
  gutschrift_versand: {
    name: 'Gutschrift an Interim Manager',
    subject: 'Deine Abrechnung für {{periode}}',
    body_text: `Hallo {{vorname}},

danke für deinen Einsatz im Mandat {{mandat}}. Anbei findest du die Gutschrift {{beleg_nr}} über {{betrag}} brutto für {{periode}}.

Das ist eine Gutschrift nach Paragraf 14 Absatz 2 UStG, du musst uns also keine eigene Rechnung schicken. Wir überweisen den Betrag auf die hinterlegte Bankverbindung.

Falls etwas nicht stimmt, schreib mir einfach kurz, dann korrigieren wir das.

Herzliche Grüße
Christian`,
  },
  rechnung_versand: {
    name: 'Rechnung an Kunden',
    subject: 'Rechnung {{beleg_nr}} für {{periode}}',
    body_text: `Sehr geehrte Damen und Herren,

anbei erhalten Sie die Rechnung {{beleg_nr}} über {{betrag}} brutto für den Leistungszeitraum {{periode}} im Mandat {{mandat}}.

Der Betrag ist ohne Abzug innerhalb von 14 Tagen fällig. Die Einzelheiten zu den abgerechneten Tagen finden Sie auf dem Beleg.

Bei Rückfragen melden Sie sich gerne jederzeit bei mir.

Mit freundlichen Grüßen
Christian Neusser
Phalanx GmbH`,
  },
};

/**
 * v1.44.0 — Die anonyme Projektanfrage an einen Kandidaten.
 *
 * Kein Kundenname, kein Vermittler, kein Budget. Was drinsteht, reicht für
 * eine Entscheidung über Interesse und Zeit, und mehr soll es nicht.
 */
DEFAULTS.projekt_anfrage = {
  name: 'Projektanfrage an einen Kandidaten',
  subject: 'Passt das zu dir? {{projekt_titel}}',
  body_text: `Hallo {{vorname}},

wir haben eine Anfrage hereinbekommen, bei der ich an dich gedacht habe.

{{projekt_titel}}
{{projekt_rahmen}}

{{projekt_beschreibung}}

{{projekt_anforderungen}}

Zwei Fragen dazu: Hast du grundsätzlich Interesse, und ab wann hättest du Zeit?

Hier kannst du direkt antworten, das dauert eine Minute:
{{antwort_link}}

Wenn es nicht passt, sag auch das gern kurz über denselben Link. Dann weiß ich Bescheid und melde mich beim nächsten Mal mit etwas Passenderem.

Antwort bitte bis {{frist}}.

Viele Grüße
Christian

Dr. Christian Neusser · Phalanx GmbH
neusser@phalanx.de · +49 9131 920 60 75`,
};

/**
 * v1.47.0 — Der Profilvorschlag an einen Kunden.
 *
 * Kurz. Wer drei Profile bekommt, will sie sehen und nicht erst einen Brief
 * lesen. Das Eigentliche steht in der Übersicht und im PDF, die Mail bringt
 * nur hin.
 */
DEFAULTS.profilvorschlag = {
  name: 'Profilvorschlag an einen Kunden',
  subject: '{{profil_wort}} zu Ihrer Anfrage: {{projekt_titel}}',
  body_text: `{{anrede}},

anbei {{profil_wort}} zu Ihrer Anfrage "{{projekt_titel}}".

{{anschreiben}}

Die Übersicht mit allen Angaben:
{{link}}

Dieselben Profile finden Sie als PDF im Anhang, falls Sie sie weiterreichen möchten.

Die Profile sind anonymisiert. Namen und Kontaktdaten gebe ich weiter, sobald Sie ein Gespräch führen möchten. Sagen Sie mir einfach, welche Profile das sind.

Mit besten Grüßen
Christian Neusser

Dr. Christian Neusser · Phalanx GmbH
neusser@phalanx.de · +49 9131 920 60 75`,
};

/**
 * v1.49.0 — Die Absage an einen Kandidaten.
 *
 * Kurz, ehrlich, ohne Scheingrund. "Leider haben wir uns für ein Profil mit
 * näherer Branchenerfahrung entschieden" ist eine Erfindung, wenn man es
 * nicht weiß, und jeder Interim Manager hat genug davon gelesen.
 *
 * Was drinsteht: Es wurde jemand anderes. Danke für die Zeit. Und eine
 * Zusage, die nichts kostet und trotzdem etwas wert ist, nämlich dass man
 * sich wieder meldet.
 */
DEFAULTS.kandidat_absage = {
  name: 'Absage an einen Kandidaten',
  subject: 'Rückmeldung zu {{projekt_titel}}',
  body_text: `Hallo {{vorname}},

kurze Rückmeldung zu {{projekt_titel}}: Der Kunde hat sich für jemand anderen entschieden.

{{zusatz}}Danke, dass du dir die Zeit genommen hast. Dein Profil bleibt bei uns, und ich melde mich, sobald etwas kommt, das besser passt.

Viele Grüße
Christian

Dr. Christian Neusser · Phalanx GmbH
neusser@phalanx.de · +49 9131 920 60 75`,
};

/**
 * v1.52.0 — Absage aus der Pipeline.
 *
 * Eigene Vorlage, weil die Lage eine andere ist als bei der Absage aus dem
 * Profilvorschlag. Dort hat der Kunde entschieden, und das darf dastehen.
 * Hier kann vieles dahinterstecken: Das Projekt wurde gestoppt, der Kunde
 * hat anders besetzt, die Anforderungen haben sich gedreht. Ein Text, der
 * sich auf einen Grund festlegt, den du nicht genannt hast, ist eine
 * Behauptung — und Kandidaten merken das.
 *
 * Also keine Erklärung, die niemand geprüft hat, dafür ein Platz für die,
 * die du geben willst.
 */
DEFAULTS.kandidat_absage_pipeline = {
  name: 'Absage an einen Kandidaten (aus der Pipeline)',
  subject: 'Rückmeldung zu {{projekt_titel}}',
  body_text: `Hallo {{vorname}},

kurze Rückmeldung zu {{projekt_titel}}: Es hat diesmal leider nicht geklappt.

{{zusatz}}Danke, dass du dir die Zeit genommen hast. Dein Profil bleibt bei uns, und ich melde mich, sobald etwas kommt, das besser passt.

Viele Grüße
Christian

Dr. Christian Neusser · Phalanx GmbH
neusser@phalanx.de · +49 9131 920 60 75`,
};

/**
 * v1.49.0 — Der Kunde hat reagiert.
 *
 * Geht an dich, nicht an den Kunden. Ein Kunde, der etwas tut und niemanden
 * erreicht, wartet, und du merkst es nicht.
 */
DEFAULTS.vorlage_reaktion = {
  name: 'Der Kunde hat auf eine Vorlage reagiert',
  subject: '{{empfaenger}}: {{was}} bei {{projekt_titel}}',
  body_text: `{{empfaenger}} hat gerade reagiert.

{{projekt_titel}}
{{kennung}}: {{was}}

{{notiz}}Stand insgesamt: {{stand}}

{{hinweis}}Zur Vorlage: {{link}}`,
};

const EDITABLE_KEYS = Object.keys(DEFAULTS);

/** Liefert die wirksame Vorlage (DB-Override oder Standard). */
async function getTemplate(tenantId, key) {
  if (!DEFAULTS[key]) throw new Error(`Unbekannte Vorlage: ${key}`);
  const row = await db('mail_templates').where({ tenant_id: tenantId, key }).first();
  return {
    key,
    name: DEFAULTS[key].name,
    subject: row?.subject || DEFAULTS[key].subject,
    body_text: row?.body_text || DEFAULTS[key].body_text,
    angepasst: Boolean(row),
    updated_at: row?.updated_at || null,
  };
}

function fill(str, vars) {
  return str.replace(/\{\{(\w+)\}\}/g, (_, k) => (vars[k] != null ? String(vars[k]) : ''));
}

/** Rendert Vorlage → { subject, html, text } im Phalanx-Mail-Layout. */
/**
 * v1.61.0 — Zwischenüberschriften, die im Textteil verschwinden.
 *
 * Eine Rundmail mit sechs Themen braucht Überschriften, sonst ist sie eine
 * Wand. Im HTML sollen sie gesetzt sein, im Textteil darf aber keine
 * Auszeichnung stehen bleiben: Wer die Mail als reinen Text bekommt, soll
 * keine Doppelkreuze lesen.
 *
 * Die Konvention ist "## " am Anfang einer Zeile. Vorhersehbar, leicht zu
 * tippen, und in der Vorschau sieht man sofort, was passiert.
 */
const NUL = '\u0000';
const UEBERSCHRIFT = /^##\s+(.+)$/;

/** Die Auszeichnung aus dem Text nehmen, für den Nur-Text-Teil. */
function ohneAuszeichnung(text) {
  return String(text || '').split('\n')
    .map((z) => z.replace(UEBERSCHRIFT, '$1'))
    .join('\n');
}

/**
 * Aus Absätzen HTML machen.
 *
 * Ein Absatz kann mehrere Zeilen haben, und eine davon kann eine
 * Überschrift sein. Dann wird der Absatz aufgeteilt, statt die Überschrift
 * mitten in einen Fließtext zu setzen.
 */
function alsHtml(text, button) {
  const { ueberschrift } = require('./mailLayout');
  return String(text).split(/\n{2,}/).map((abs) => {
    const teile = [];
    let sammler = [];
    /*
     * Einzelne Zeilenumbrüche werden zu Leerzeichen, nicht zu <br />.
     *
     * Das war der Fehler, der die hässlichen Zeilen gemacht hat: Der Text
     * wird in einer Datei auf 76 Zeichen umbrochen, und jeder dieser
     * Umbrüche wurde in der Mail zu einem harten Zeilenumbruch. Auf einem
     * Telefon mit halber Breite steht dann die Hälfte jeder Zeile allein,
     * und manchmal nur ein Wort.
     *
     * Ausnahme sind Blöcke aus kurzen Zeilen: Signatur, Anschrift,
     * Aufzählung. Dort ist der Umbruch gewollt, und eine Adresse in einer
     * Zeile wäre falsch. Die Grenze liegt bei 45 Zeichen, was Adressen und
     * Namen zuverlässig trifft und Fließtext zuverlässig nicht.
     */
    const absatzSchliessen = () => {
      if (!sammler.length) return;
      const kurz = sammler.filter((z) => z.trim()).every((z) => z.trim().length <= 45);
      const inhalt = kurz && sammler.length > 1
        ? sammler.join('<br />')
        : sammler.join(' ').replace(/\s{2,}/g, ' ').trim();
      teile.push(`<p style="margin:0 0 15px;">${inhalt}</p>`);
      sammler = [];
    };
    for (const z of abs.split('\n')) {
      const m = z.match(UEBERSCHRIFT);
      if (m) { absatzSchliessen(); teile.push(ueberschrift(m[1])); } else { sammler.push(z); }
    }
    absatzSchliessen();
    return teile.join('\n');
  }).join('\n')
    // Der Platzhalter benutzt Nullbytes: Die kann niemand aus Versehen in
    // einen Mailtext tippen, ein Wort wie LINK schon.
    .replace(new RegExp(`<p style="margin:0 0 14px;">${NUL}LINK${NUL}</p>`, 'g'), button)
    .replace(new RegExp(`${NUL}LINK${NUL}`, 'g'), button);
}

function render(tpl, vars) {
  const { layout, button: knopf } = require('./mailLayout');
  // v1.61.0: Profil pflegen, phalanx.de, abmelden, austragen. Kommt von
  // der aufrufenden Stelle, weil nur sie weiß, an wen die Mail geht.
  const { mailLinks = null } = vars;
  const subject = fill(tpl.subject, vars);
  const text = ohneAuszeichnung(fill(tpl.body_text, vars));

  const button = vars.link ? knopf(vars.link, vars.link_label || 'Zum Phalanx Expert Network') : '';
  const htmlBody = alsHtml(fill(tpl.body_text, { ...vars, link: `${NUL}LINK${NUL}` }), button);

  /*
   * Die Vorschauzeile: der erste Satz, der keine Anrede und keine
   * Überschrift ist. Ohne sie zeigt Gmail "Hallo Christian," neben dem
   * Betreff, und das ist eine verschenkte Zeile in jeder Liste.
   */
  const vorschauText = text.split(/\n+/).map((z) => z.trim())
    .find((z) => z.length > 30 && !/^hallo\b/i.test(z)) || null;

  /*
   * Der große Aufruf zum Pflegen.
   *
   * Nur, wenn die Mail nicht schon einen eigenen Knopf hat: Eine
   * Bestätigungsmail mit zwei großen Knöpfen nebeneinander führt dazu,
   * dass der falsche geklickt wird. Der eigene Zweck der Mail hat
   * Vorrang; das Pflegen bleibt dann der Link in der Fußzeile.
   */
  const { profilAufruf } = require('./mailLayout');
  const aktion = mailLinks && mailLinks.profil && !vars.link
    ? profilAufruf(mailLinks.profil) : null;

  const { fusszeile } = require('./mailrechte');
  const html = layout(htmlBody, {
    vorschauText,
    aktion,
    fusszeile: mailLinks ? fusszeile(mailLinks, { profilImBlock: !!aktion }) : null,
  });

  // Link nur anhängen, wenn er nicht ohnehin per {{link}} im Text steht (sonst doppelt).
  let textOut = tpl.body_text.includes('{{link}}') || !vars.link ? text : `${text}\n\n${vars.link}`;
  // Was in der HTML-Fassung ein Knopf ist, muss in der Textfassung eine
  // Zeile sein. Sonst steht der wichtigste Weg nur im Bildformat.
  if (aktion) textOut += `\n\nProfil pflegen (ohne Anmeldung): ${mailLinks.profil}`;
  return { subject, html, text: textOut };
}

module.exports = { DEFAULTS, EDITABLE_KEYS, getTemplate, render, ohneAuszeichnung, UEBERSCHRIFT };
