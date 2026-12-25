# Changelog

Versionsschema: v\<Major>.\<Sprint>.\<Patch>. Sprintabschluss endet auf .0, Korrekturen zählen den Patch hoch.

## v1.64.1 — Was die neue Pruefung sofort gefunden hat

Der erste Lauf der CI aus v1.64.0 ist rot geworden, und zwar zu Recht:
`npm audit` fuer den Client meldete vier Schwachstellen in react-router 6,
darunter eine hohe. Beim Durchgang zuvor hatte ich nur den Server
geprueft — genau der blinde Fleck, gegen den die Pruefung gebaut wurde.

- **react-router-dom von 6 auf 7.** Die vier Meldungen betreffen offene
  Weiterleitungen (ein Rueckstrich beziehungsweise ein Tabulator in einem
  Pfad genuegt, um an der Normalisierung vorbei auf eine fremde Adresse
  umzuleiten) und eine ReDoS in `matchPath`. Fuer eine Anwendung mit
  Anmeldung und Weiterleitung nach dem Login ist die erste Gattung die
  unangenehmere.

  Zum Hauptversionssprung: Die Anwendung benutzt zehn Bausteine aus
  react-router (BrowserRouter, Routes, Route, Navigate, Link, NavLink,
  useLocation, useNavigate, useParams, useSearchParams), und alle zehn
  sind in 7 unveraendert. Die beiden Umstellungen, die in 7 Vorgabe
  werden, greifen hier nicht: Es gibt keine relativen Links innerhalb
  einer Splat-Route, und die einzige `path="*"` leitet absolut um.
  Null Schwachstellen in Server und Client.

## v1.64.0 — Schneller, sicherer, und kuenftig faellt es frueher auf

Ein Durchgang ueber Geschwindigkeit, Sicherheit und das Verhalten auf
dem Telefon. Der groesste Teil davon war nicht neu zu bauen, sondern
nachzuholen.

### Geschwindigkeit: Erstaufruf von 575 auf 68 Kilobyte

Drei Dinge, die zusammen den Faktor 8,4 ergeben.

- **Nichts wurde komprimiert ausgeliefert.** Railway schiebt keinen
  Webserver davor, der das von allein taete, und im Haus hat es niemand
  getan. Eine Zeile `compression`, Schwelle 1 Kilobyte.
- **Die ganze Anwendung lag in einer Datei.** Ein Experte, der sein
  Profil pflegt, lud die Abrechnung, die Berichte und das
  Ansprache-Cockpit mit. Jetzt wird jede Seite per `lazy()` geholt,
  wenn sie gebraucht wird; nur die Anmeldung bleibt fest eingebunden.
  Aus einem Stueck von 575 Kilobyte wurden 56, von denen beim ersten
  Aufruf drei geladen werden.
- **Die Dateien hatten keine Cache-Anweisung.** Vite haengt jedem Namen
  einen Hash an, sie koennen also nie veralten: ein Jahr, `immutable`.
  index.html ist ausgenommen und bleibt ungecacht — sie ist die eine
  Stelle, an der eine neue Fassung bekannt wird.

React und der Router liegen in einem eigenen Stueck. Sie aendern sich
alle paar Monate, der eigene Code bei jedem Release; zusammen in einer
Datei wuerfe jeder Release auch den Teil weg, der gleich geblieben ist.

### Sicherheit

- **Content-Security-Policy**, die bisher ausgeschaltet war
  (`contentSecurityPolicy: false`). Sie steht in `utils/csp.js`, mit der
  Begruendung fuer jedes Zugestaendnis. `script-src` ist eng, `connect-src`
  auch: Selbst wenn Skript einliefe, koennte es die Daten nirgendwohin
  schicken.

  Sie laeuft zunaechst **nur im Meldebetrieb**. Eine zu enge Regel macht
  Seiten weiss, und zwar erst beim Aufruf, nicht beim Bauen. Verstoesse
  landen ueber `/api/csp-bericht` im Protokoll. Ein paar Tage so laufen
  lassen, dann `CSP_MODUS=erzwingen` setzen. `CSP_MODUS=aus` ist der
  Notausgang, damit niemand einen Release zurueckrollen muss.
- **Zehn gemeldete Schwachstellen, jetzt null.** Fuenf liessen sich mit
  `npm audit fix` erledigen. zod brauchte den Sprung auf 4 — und der
  haette an vierzehn Stellen still eine leere Fehlermeldung erzeugt, weil
  `error.errors` dort `error.issues` heisst. Deshalb jetzt eine Funktion
  `ersterFehler()` statt vierzehn Zugriffe; sie kennt beide
  Schreibweisen und nennt zusaetzlich das betroffene Feld.
  Die archiver-Kette (glob, minimatch) ist ueber `overrides` geloest:
  archiver 8 laedt wegen eines ESM-Konflikts weiterhin nicht.

### Dass es kuenftig frueher auffaellt

Das war der eigentliche Auftrag, und der Befund dazu war, dass es gar
keine automatische Pruefung gab. Dass die zehn Schwachstellen wochenlang
dastanden, ist die Folge davon.

- `.github/workflows/pruefung.yml`: bei jedem Push die 571 Tests in drei
  Bloecken, der Client-Build und `npm audit` fuer Server und Client.
  Die Schwelle steht auf `moderate` und damit strenger als ueblich — in
  dieser Anwendung liegen Kontaktdaten von Expertinnen und Experten.
  Zusaetzlich ein Lauf jeden Montag ohne Aenderung: Eine neue
  Schwachstelle entsteht ohne unser Zutun.
- `.github/dependabot.yml`: woechentliche Vorschlaege, kleine Spruenge
  gebuendelt, Hauptversionen einzeln. Melden ohne Vorschlagen fuehrt
  dazu, dass die Meldung jede Woche erneut kommt und irgendwann niemand
  mehr hinsieht.
- `engines` in allen drei package.json. Ohne das waehlt jede Umgebung
  eine andere Node-Fassung.

### Auf dem Telefon

Rund fuenfzehn Seiten der Verwaltung zeigen Tabellen, und die ragten aus
dem Bild heraus: Was rechts stand, war nicht erreichbar. Alle benutzen
dieselbe Klasse, also loest eine Regel den Fall fuer alle.

Querscrollen statt Kartenansicht, und das ist eine Entscheidung: Eine
Tabelle mit acht Spalten in Karten umzubrechen braucht je Seite die
Festlegung, welche Angabe die Ueberschrift ist und welche weg darf. Das
ist redaktionelle Arbeit. Die erste Spalte haftet dafuer beim Scrollen
— sie traegt den Namen, und ohne sie weiss man nach zwei Spalten nicht
mehr, wessen Zahlen man liest.

Sieben neue Tests in `test/v164.test.js` fuer die Dinge, die unsichtbar
sind, solange sie stimmen: CSP-Modi, Meldestelle, Kompression,
Cache-Anweisungen. 571 Tests gruen.

## v1.63.0 — Die Pruefliste schlaegt vor, sie entscheidet nicht mehr

Markus Drewes hat auf die Dezember-Rundmail geantwortet: Bei ihm sind
alle zehn Stationen Mandate, bis auf zwei vor fuenfundzwanzig Jahren.
Die Pruefliste hatte drei erkannt. Fuer die uebrigen sieben gab es
keinen Weg ausser Abtippen.

Der Fehler sass nicht in der Erkennung. Dass ein "Senior Media Relations
Officer bei OSRAM" nach Anstellung aussieht, ist aus den Daten heraus
nicht anders zu entscheiden, und die Zurueckhaltung ist Absicht: Die
erste Fassung hatte im Probelauf gegen eine echte Karriereliste zwei von
sechs falsch zugeordnet. Der Fehler sass daneben. Der Uebernahmeknopf
stand ausschliesslich im Vorschlagskasten, also entschied die Erkennung
faktisch, was moeglich war, statt nur vorzuschlagen. Das ist die falsche
Rollenverteilung: Wessen Karriere das ist, weiss der Experte besser als
ein Wortvergleich auf Stellenbezeichnungen.

- Jede Station in der Karriereliste hat jetzt "Ist ein Mandat", ohne
  Ruecksicht auf die Einstufung.
- Wer mehrere umzuraeumen hat, hakt sie an: "Alle auswaehlen" und
  "n als Projektreferenz uebernehmen". Markus' Fall sind damit zwei
  Klicks. Neue Route `POST /api/experts/me/referenzen/uebernehmen` mit
  einer Liste von IDs; eine misslungene haelt die uebrigen nicht auf,
  denn wer zehn anhakt, will nach einem Fehler nicht von vorn anfangen.
- Uebernommene Stationen stehen nicht mehr in der Karriereliste. Sie
  blieben bisher stehen und waren nur markiert; bei Markus haette am
  Ende alles doppelt dagestanden, zehn Referenzen und zehn
  Karriereeintraege. Sie sind nicht verschwunden, sondern eine Zeile
  tiefer aufklappbar.

Fuenf neue Tests in `test/v157.test.js`, darunter die Uebernahme einer
Station, welche die Pruefliste als Anstellung fuehrt. 564 Tests gruen.

## v1.62.0 — Die Versionsnummer wird ein Knopf

Was hinter der Zahl in der Fusszeile steckt, wusste bisher nur, wer die
Datei im Repository aufschlug. Also hat es niemand getan. Jetzt oeffnet
ein Klick auf die Nummer ein Fenster mit den Eintraegen.

- Neue Route `GET /api/changelog`. Sie liest CHANGELOG.md, zerlegt sie an
  den Versionsueberschriften und liefert die letzten zwoelf Eintraege;
  mit `?alle=1` die ganze Geschichte. Die Datei hat achtundsiebzig
  Kilobyte und waechst: Sie ins Bündel zu backen hiesse, sie bei jedem
  Seitenaufruf mitzuladen, damit sie einmal im Quartal jemand liest.
  Deshalb wird sie geholt, wenn jemand klickt.
- **Nur fuer die Verwaltung.** Der Changelog ist hausintern geschrieben.
  Er nennt Beschwerden beim Namen, erklaert Fehlentscheidungen und
  beschreibt Innenleben. Das ist seine Staerke und der Grund, ihn nicht
  an Experten und Kunden auszuliefern: Sonst muesste er kuenftig fuer
  fremde Augen geschrieben werden, und dann taugt er fuer niemanden
  mehr. Fuer alle anderen bleibt die Zahl, was sie war.
- Der Dialog bringt einen kleinen Markdown-Leser mit, statt eine
  Bibliothek aufzunehmen. Der Changelog benutzt fuenf Dinge: Absaetze,
  Aufzaehlungen, Fettschrift, Festbreite und Zwischenueberschriften. Und
  es entsteht dabei kein HTML aus dem Text, sondern React-Knoten: Aus
  dem Changelog kann nichts ausbrechen, was dort einmal hineingeraet.
- Escape schliesst, ein Klick daneben auch.

Sechs neue Tests, 553 Tests gruen.

## v1.61.3 — Das Logo in der Vorschau, und die Versionsnummer stimmt wieder

Zwei Dinge, die beide daher kamen, dass eine Angabe an zwei Stellen lag.

**Das Logo blieb leer, obwohl alles gesetzt war.** Die Ursache war nicht
die Adresse, die stimmte. Helmet setzt auf jede Antwort
`Cross-Origin-Resource-Policy: same-origin`. Die Mailvorschau zeigt das
HTML in einem abgeschotteten Rahmen (`sandbox=""`), und der hat keinen
eigenen Ursprung: Fuer ihn ist jedes Bild fremd, also verwirft der
Browser es. Dieselbe Schranke trifft ein Mailprogramm, das das Logo von
aussen laedt.

- Fuer Bilddateien steht der Kopf jetzt auf `cross-origin`. Nur dafuer.
  API-Antworten bleiben zu. Ein oeffentliches Logo ist nichts, was
  geschuetzt werden muesste; es steht so schon auf phalanx.de.

**In der Fusszeile stand v1.37.0.** Bei einer Anwendung, die bei v1.61
war: vierundzwanzig Releases Rueckstand. Die Zahl lag in
`client/src/version.js` und wollte bei jedem Release von Hand
mitgepflegt werden. Das passiert auf Dauer nicht.

- `vite.config.js` liest sie jetzt aus `client/package.json` und reicht
  sie als `__APP_VERSION__` in den Bauvorgang. Die Datei `version.js`
  gibt nur noch weiter, was von dort kommt. Vergessen laesst sie sich
  damit nicht mehr.

Ein neuer Test, 547 Tests gruen.

## v1.61.2 — Die Adresse der Anwendung steht an einer Stelle

Aufgefallen an einem leeren Bildrahmen in der Mailvorschau, und dahinter
lag etwas Groesseres.

Die Regel, unter welcher Adresse die Anwendung erreichbar ist, stand in
sieben Dateien abgeschrieben, jedes Mal mit demselben Rueckfall auf
`http://localhost:5173`. Auf dem Entwicklungsrechner ist das richtig. Im
Betrieb ohne gesetztes `APP_URL` und ohne `RAILWAY_PUBLIC_DOMAIN` heisst
es: Der Abmeldelink einer Rundmail an hunderte Empfaenger zeigt auf
deren eigenen Rechner. Niemand merkt es beim Schreiben, alle merken es
nach dem Versand, und zurueckholen laesst sich nichts.

- Neue Datei `utils/appUrl.js`. Der Rueckfall haengt jetzt an `NODE_ENV`:
  im Betrieb `https://experts.phalanx.de`, sonst der Entwicklungsserver.
  Ein Schraegstrich am Ende von `APP_URL` wird abgeschnitten, sonst steht
  er doppelt im Link.
- Umgestellt: `mailLayout`, `mailrechte`, `matchAlert`, `providers/mail/
  templates`, der Einladungszyklus in `jobs/index.js`. Die
  LinkedIn-Weiterleitung bleibt, wo sie ist; sie hat ihren eigenen Port
  und nichts mit Mails zu tun.
- Beim Start steht im Protokoll, wohin die Links zeigen, und ob die
  Adresse geraten ist.
- Die Rundmailvorschau warnt, wenn geraten wird. Das ist die letzte
  Stelle vor der Freigabe, an der es noch jemand sieht.

Zwei neue Tests, 546 Tests gruen.

## v1.61.1 — Kopf repariert, linksbuendig, grosser Pflegeknopf

Drei Korrekturen an der Mail aus v1.61.0, bevor sie hinausgeht.

**Der Kopf war kaputt.** `LOGO_URL()` lieferte ohne gesetztes `APP_URL`
den Pfad `/phalanx-logo.png` ohne Gastgeber. Ein Mailprogramm hat keine
Seite, gegen die es einen relativen Pfad aufloesen koennte, also blieb an
der Stelle ein leerer Rahmen. Jetzt faellt die Adresse auf
`https://experts.phalanx.de` zurueck. Das Bild hat zusaetzlich eine feste
Hoehe (140 mal 116), sonst springt der Kopf in Outlook, solange das Bild
noch nicht geladen ist.

**Linksbuendig statt Blocksatz.** Der Blocksatz hielt eine Fassung lang.
In einer 600 Pixel breiten Spalte reisst er bei langen deutschen Woertern
Loecher zwischen die Woerter, und `hyphens:auto` fing das nur in Apple
Mail und neueren Gmail-Fassungen ab; Outlook trennt nicht. 12 Punkt und
Zeilenabstand 1,15 bleiben.

**Ein grosser Knopf zum Pflegen.** Das Netzwerk ist nur so viel wert wie
die Aktualitaet der Profile, und ein Link in der Fusszeile zwischen drei
anderen Links wird nicht geklickt. Deshalb steht ueber der Fusszeile jetzt
ein eigener Block mit Ueberschrift ("Ist Ihr Profil noch aktuell?") und
einem Knopf in Navy, VML-Fassung fuer Outlook inklusive. In der
Textfassung steht derselbe Weg als Zeile.

- Der Block erscheint nur, wenn die Mail nicht schon einen eigenen Knopf
  hat. Zwei grosse Knoepfe nebeneinander heisst, dass der falsche
  geklickt wird; eine Bestaetigungsmail hat einen Zweck, und der hat
  Vorrang. Dann bleibt das Pflegen der Link in der Fusszeile.
- Steht der Block, entfaellt "Profil pflegen" in der Fusszeile. Nicht
  zweimal dasselbe in einer Mail.

**Betreff.** "wo ich eure Hilfe brauche" ist jetzt "wo wir eure Hilfe
brauchen". Phalanx sind mehr als einer.

Die Vorschau in der Verwaltung rendert jetzt mit den Links eines echten
Empfaengers, zeigt also Pflegeknopf und Fusszeile so, wie sie ankommen.
Vorher fehlten dort genau die Teile, die man vor der Freigabe sehen will.

Fuenf neue Tests in `test/v161.test.js`, 544 Tests gruen.

## v1.61.0 — Mails sehen aus wie Phalanx, und man kann sie abbestellen

Das Design-System aus v1.34.0 kam in der Oberflaeche an, in den Mails nie.
Dort stand weiter Arial auf dem alten Blau #0f2a4a, und jede Mail sah aus wie
von einem anderen Absender.

**Das Layout.** Neue Datei `utils/mailLayout.js`, von dort beziehen jetzt alle
Mails ihren Rahmen: das echte Logo, Goldlinie, Papier als Grund, Georgia fuer
Ueberschriften. Tabellen und Inline-Styles, weil Outlook mit der Word-Engine
rendert und Flexbox dort nicht existiert. Der Knopf hat eine VML-Fassung,
sonst waere er in Outlook nur blauer Text.

- Das Logo ist die echte Datei, keine nachgesetzte Wortmarke, und ohne
  Untertext. In `components/Logo.jsx` steht der Satz, der das entscheidet:
  Ein Logo zeichnet man nicht nach, man verwendet es. Der Preis ist bekannt:
  Viele Postfaecher laden Bilder erst auf Klick, dann traegt der Alt-Text die
  Marke.
- Typografie nach Hausvorgabe: 12pt, Zeilenabstand 1,15, Blocksatz mit
  Silbentrennung.
- Vorschauzeile fuer Gmail und Apple Mail. Ohne sie steht dort "Hallo
  Christian," neben dem Betreff.
- Zwischenueberschriften mit "## " am Zeilenanfang. Im HTML gesetzt, im
  Nur-Text-Teil ohne die Doppelkreuze.
- Vorschau vor dem Freigeben, gerendert mit einem echten Empfaenger, mit
  Hinweisen auf unbekannte Platzhalter, Markdown im Text und zu lange
  Betreffzeilen.

**Behoben:** Einzelne Zeilenumbrueche wurden zu harten Umbruechen. Auf dem
Telefon stand dann die Haelfte jeder Zeile allein, manchmal nur ein Wort.
Jetzt fliesst Fliesstext; Bloecke aus kurzen Zeilen (Signatur, Anschrift)
behalten ihre Umbrueche.

**Abmelden, pflegen, gehen.** Eine Rundmail ohne Abmeldemoeglichkeit ist
angreifbar. Drei Stufen, die man auseinanderhalten muss:

- Keine Rundmails mehr. Projektanfragen laufen weiter.
- Gar keine Mails mehr. Das Profil bleibt.
- Austragen aus dem Netzwerk, Art. 17 DSGVO.

Die Loeschung wird angefragt, nicht vollzogen: Ein Klick aus einer Mail darf
kein Profil vernichten, an dem jemand zwanzig Jahre gebaut hat, zumal
Mailprogramme Links beim Scannen vorab aufrufen. Loeschanfragen stehen unter
`/api/experts/loeschanfragen` mit Wartezeit und werden ab drei Wochen als
dringend markiert; die Frist aus Art. 12 DSGVO ist ein Monat.

Dazu: List-Unsubscribe-Kopf, damit Gmail und Outlook ihren eigenen
Abmeldeknopf zeigen. Das klingt nach Nachteil, ist aber der staerkste Hebel
fuer Zustellbarkeit: Eine Abmeldung wiegt fuer die Reputation viel leichter
als eine Spam-Meldung.

Jede Mail traegt jetzt vier Links: Profil pflegen (ohne Anmeldung),
phalanx.de, keine Rundmails mehr, austragen.

Migration 0052.

## v1.60.0 — Satz, Spesen und Termin stehen in der Anfrage

Letzte Etappe aus dem Klaiton-Vergleich. Drei Dinge, die bisher im Gespraech
geklaert wurden und deshalb in jedem Vorgang einzeln Zeit kosteten.

**Der Kundensatz, getrennt vom Einkauf.** `tagessatz_von_eur` stand schon am
Projekt, aber ohne Angabe, welche Seite gemeint ist. Genau daran ist v1.47.1
gescheitert: In einem Feld stand ein Stundensatz, und heraus kamen 210 EUR am
Tag fuer einen Geschaeftsfuehrer.

- `satz_kunde_cent` ist ausdruecklich das, was der Kunde zahlt, mit einer
  Einheit daneben: Tag oder Stunde. Nie wieder raten.
- Gerechnet wird in eine Richtung, vom Kundensatz zum Einkauf. Und richtig
  herum: 1.680 bei 20 Prozent sind 1.400 Einkauf, nicht 1.344.
- Gewarnt wird beim Anlegen und beim Aendern, nicht erst beim Vorlegen. Ein
  Tagessatz unter 400 EUR fragt zurueck, ob ein Stundensatz gemeint war.

**Die Spesenregelung** ist ein Feld am Projekt statt eines Satzes, den jemand
in eine Notiz schreibt. Vier Faelle, in jeder Unterlage gleich.

**Das Interviewfenster** steht in der Kandidatenanfrage. Der Kandidat
beantwortet die Terminfrage beim Interessebekunden mit, und die Terminfindung
ist erledigt, bevor sie beginnt. Damit ist die seit Wochen offene Etappe D
kleiner geworden, statt gebaut zu werden.

Was der Kandidat sieht: den Kundensatz und die Spesenregel. Nicht die Marge.
Klaiton legt seinen Anteil offen, weil er dort immer 25 Prozent betraegt und
nachrechenbar ist; bei Aufschlaegen, die je Kunde verschieden sind, schafft
Offenlegung nur Verhandlungsdruck im Einzelfall, ohne dass der Kandidat mehr
bekaeme.

Migration 0051.

## v1.59.0 — Eine Pflichtanforderung kostet keine Punkte, sie schliesst aus

Bis hierher zaehlte das Matching: Wer sieben von zehn Anforderungen
erfuellte, bekam 70 Prozent, egal welche drei fehlten. Das ist die falsche
Rechnung. Ein Projekt, das "Zulassung als Wirtschaftspruefer" verlangt, hat
keinen 70-Prozent-Treffer in jemandem, der sie nicht hat.

Vierte Etappe aus dem Klaiton-Vergleich. Die Felder gab es schon: Der
Anfrageleser trennt Must und Nice seit v1.42.0, benutzt hat sie nur die
Vorlage. Eine Migration war nicht noetig.

- Fehlt eine Pflichtanforderung, ist der Treffer ausgeschlossen, nicht
  abgewertet. Mit Nennung der Anforderung.
- Ausgeschlossene verschwinden nicht, sie stehen unten mit dem Grund.
  Wer sieht, dass eine Anforderung drei gute Leute aussortiert, kann sie
  streichen.
- In der Liste steht bei ihnen "Pflicht fehlt" statt "0 %". Eine Null waere
  eine Bewertung, und bewertet wurde gar nicht.
- Die Kuer zaehlt weiter in Punkten, hoechstens zehn. Sie ist der
  Unterschied zwischen "geht" und "passt gut".
- Geprueft wird gegen den Profiltext, nicht gegen Skill-IDs: "Zulassung als
  Wirtschaftspruefer" legt niemand als Skill an. Zusammengesetzt aus
  Berufsbezeichnung, Kurzprofil, Skillnamen und Projektreferenzen.
- Ohne Profiltext wird nichts behauptet: kein Ausschluss, keine Kuer-Punkte.

Zwei Funde beim Probieren, beide im Code behoben: Der Bindestrich muss
trennen, sonst findet "Carve-out-Erfahrung" nie das "Carve-out" im Profil.
Und die Wortlaenge musste von vier auf drei, sonst fallen SAP, ERP, M&A,
CRO und IFRS durch — also genau die Begriffe, die am meisten aussagen. Der
Preis dafuer ist eine Liste kurzer Funktionswoerter, die ausdruecklich
nicht zaehlen; ohne sie wuerde "als" jede Anforderung belegen.

## v1.58.0 — Was geprueft ist, zaehlt anders als was behauptet ist

Dritte Etappe aus dem Klaiton-Vergleich, und die, die am schwersten
nachzumachen ist: Eine bestaetigte Referenz kann kein Wettbewerber
vorweisen, der sie nie erhoben hat.

**Referenzen bekommen einen Status, der etwas bedeutet.** Vier Stufen:
offen, selbst bestaetigt, vom Haus bestaetigt, vom Auftraggeber bestaetigt.
Nur die letzte kann ein Kunde nicht anzweifeln.

- Ein Bestaetigungslink fuer den damaligen Auftraggeber, 30 Tage gueltig,
  ohne Konto. Dieselbe Mechanik wie die Kundenbewertung aus v1.15.0.
- Der Link geht **nicht** von allein raus. Einen ehemaligen Auftraggeber
  anzuschreiben ist eine Beziehungsentscheidung, keine Systemfunktion.
- Wer per Link hereinkommt, sieht genau eine Referenz. Nicht das Profil,
  nicht die anderen Mandate, nicht den Tagessatz.
- Der Name des Bestaetigenden bleibt im Haus. Er ist der Beleg, falls
  jemand nachfragt, nicht das Verkaufsargument.
- Ein Widerspruch wird genauso festgehalten wie eine Zustimmung. Wer "so
  war das nicht" antwortet, hat etwas Wichtiges gesagt.
- Im Profilvorschlag steht "4 von 6 Referenzen bestaetigt". Gezaehlt wird
  nur, wofuer jemand anderes geradesteht; die Selbstauskunft zaehlt nicht
  mit, sonst waere die Zahl wertlos.

**Skills bekommen eine Skala mit Ankern.** Drei Stufen statt Freitext:
Grundkenntnis (bis 3 Jahre oder 2 Projekte), Fortgeschritten (3 bis 5),
Experte (mehr als 5). Die Anker sind der ganze Trick — ohne sie ist jeder
ueberall Experte.

Dazu etwas, das Klaiton nicht kann: Seit v1.57.0 stehen die Referenzen mit
Branche und Zeitraum in der Datenbank, also laesst sich gegenrechnen. Wer
sich hoeher einstuft, als seine Referenzen hergeben, bekommt einen Hinweis
— keine Ablehnung. Vielleicht hat er Erfahrung, die er nie erfasst hat.

Migration 0049. `expert_skills.level` bleibt stehen; eine Spalte zu
loeschen, in der zweihundert Menschen etwas eingetragen haben, waere
vermessen.

## v1.57.1 — Die Pruefliste behauptet weniger und sagt mehr

Ein Probelauf gegen eine echte Karriereliste hat die Erkennung aus v1.57.0
widerlegt: "Consultant bei KPMG" und "Senior Consultant bei Weissman & Cie."
wurden als Mandate vorgeschlagen. Beides waren Festanstellungen. Beratungen
beschaeftigen Consultants fest; das Wort allein sagt gar nichts.

Zwei von sechs Vorschlaegen falsch — eine Liste mit dieser Quote wird nach
dem zweiten Mal nicht mehr gelesen.

- Drei Einstufungen statt zwei: **Mandat** (eindeutig, etwa "Interim CFO",
  "CRO"), **unklar** (kann beides sein, etwa "Consultant",
  "Geschaeftsfuehrer", "Partner") und **Anstellung**.
- Nur die eindeutigen werden vorgeschlagen. Die unklaren stehen in einer
  zweiten Liste darunter, mit dem Satz dazu, warum wir es nicht entscheiden
  koennen: "Geschaeftsfuehrer" ist bei einer fremden Firma oft ein Mandat
  und bei der eigenen die Selbstaendigkeit selbst.
- Eine Beraterrolle bei einer Beratung (KPMG, PwC, "… Consulting GmbH")
  bekommt den Zusatz "oft eine Anstellung". Das reicht nicht fuer ein Nein,
  aber es hilft beim Aussortieren.

An der echten Liste: 4 eindeutige Mandate, alle richtig. 8 zum Ansehen.
2 bleiben Karriere.

## v1.57.0 — Ein Mandat ist weder Anstellung noch Ausbildung

Bis hierher gab es zwei Gattungen: `career_steps` fuer den Werdegang und
`educations` fuer Abschluesse. Ein Interim-Mandat passte in keine von beiden
und landete zwischen den Festanstellungen. Damit fehlte genau das, was einen
Interim-Manager verkauft: Branche, Rolle im Projekt, Ergebnis, Zeitraum.

Zweite Etappe aus dem Klaiton-Vergleich. Dort heisst die dritte Gattung
"Projektreferenzen" und ist die laengste Liste im Profil, und das ist kein
Zufall: Wer seit zwanzig Jahren selbstaendig ist, hat zwei Anstellungen und
vierzig Mandate.

- Migration 0048: eigene Tabelle mit Titel, Rolle, Branche, Zeitraum,
  Ergebnis, Volumen. Der Zeitraum sind zwei Datumsfelder, kein Freitext —
  sonst laesst sich nicht sortieren und nicht rechnen.
- Der Auftraggeber steht zweimal da: anonym ("Maschinenbauer, 400 MA") fuer
  den Profilvorschlag, als Klarname nur fuer dich. Der Klarname geht nie
  nach aussen; der damalige Auftraggeber hat dem nie zugestimmt.
- Eine Pruefliste schlaegt vor, welche Karrierestationen in Wahrheit Mandate
  sind, erkannt an der Rolle und nicht an der Firma. "Interims CFO" ja,
  "Buchhalter bei der FATH Interim GmbH" nein, "Praktikant Interim
  Management" auch nein.
- Uebernommen wird auf Klick, nie automatisch, und die Karrierestation
  bleibt stehen. Wer sich vertut, kommt zurueck.
- Referenzen fliessen ins Kurzprofil und in den Profilvorschlag. Dort
  stehen die, die zu den Anforderungen des Projekts passen, oben — ein
  Kunde, der "Carve-out" ausgeschrieben hat, will den Carve-out sehen und
  nicht das ERP-Projekt von letztem Jahr.
- `jahreInBranche()` rechnet Branchenerfahrung aus den Referenzen. Das ist
  die Vorarbeit fuer die Skill-Skala mit Ankern in v1.58.0.

Die Abgrenzung steht als Satz ueber den drei Abschnitten, weil sie sonst
niemand trifft: Ohne ihn landen Mandate mal hier und mal dort, und dann sind
beide Listen unbrauchbar.

## v1.56.0 — Abschnitte, die sich schliessen lassen

Die Seiten sind ueber fuenfzig Versionen gewachsen, und jede hat etwas
hinzugefuegt. Das Dashboard hatte sechs Bloecke untereinander, die
Datenpflege acht. Wer den Tagessatz aendern wollte, scrollte an Dokumenten,
Stationen und Ausbildung vorbei.

Erste Etappe aus dem Klaiton-Vergleich, und die Grundlage fuer die
folgenden: Was dort an Feldern dazukommt, braucht eine Oberflaeche, die
tiefer wird statt laenger.

- Neue Komponente `Abschnitt`: auf- und zuklappbar, der Zustand bleibt je
  Nutzer und Abschnitt erhalten.
- Zu heisst nicht unsichtbar. Die Kopfzeile traegt die eine Zahl,
  deretwegen man hinsieht: "4 offen · aelteste seit 3 Tagen", "Interim:
  1400 EUR", "12 Eintraege".
- Was draengt, oeffnet sich selbst: offene Absagen und liegengebliebene
  Kandidaten. Aber nur beim Dazukommen, nicht bei jedem Aufruf, sonst
  streitet die Oberflaeche mit dem Nutzer.
- Umgestellt: Dashboard (Aktivitaet, offene Absagen, wer steckt wo,
  Module), Datenpflege im Self-Service (Stationen, Ausbildung,
  Tagessaetze, Datenschutz), Projektakte (Hidden-Links,
  Matching-Vorschlaege).
- Ein geschlossener Abschnitt wird nicht nur versteckt, sondern gar nicht
  gezeichnet. Was zu ist, soll auch nichts kosten.

Vorgaben nach Nutzen: Tagessaetze offen, weil ein veralteter Wert Geld
kostet; Module und Datenschutz zu, weil man sie gezielt sucht; leere
Abschnitte offen, weil eine leere Liste eine Aufforderung ist.

## v1.55.0 — Pakete auf einen sicheren Stand

Die Codepruefung vom 15.11.2026 meldete serverseitig 13 Verwundbarkeiten,
davon 1 kritische und 6 hohe. Nach diesem Durchgang sind es 8, alle mittel
bis auf eine.

Behoben ohne Bruchrisiko (`npm audit fix`):

- `proxy-addr` 2.0.7 bis 2.0.8 — die kritische. IP-Spoofing ueber
  IPv4-in-IPv6-Adressen, und wir werten die Herkunftsadresse fuer
  Ratenbegrenzung und Protokoll aus.
- `multer` 2.2.0 bis 2.5.0 — sechs Meldungen zu Dienstverweigerung beim
  Hochladen, darunter ein Umgehen der Groessengrenze.
- `body-parser` 1.20.9, `brace-expansion` 2.1.8. `image-size` ist mit der
  Aktualisierung ganz aus dem Baum gefallen.

Eigene Korrektur statt Hauptversionssprung:

- Fuenf Eingabelisten hatten keine Obergrenze (`kapitalpartner.js`,
  `projects.js`). Genau darueber greift die zod-Meldung GHSA-mrhx-c7xc-m3w5:
  Zod arbeitet eine Liste vollstaendig ab, bevor eine Pruefung greift. Die
  Grenzen stehen jetzt da, die Einzelwerte sind ebenfalls begrenzt. Der
  Rumpf war ohnehin auf 1 MB begrenzt; zusammen ist der Weg zu.

Nicht gemacht, mit Begruendung:

- `archiver` 8.0.0 wurde versucht und zurueckgenommen: Das Paket laedt
  nicht, ein ESM-Konflikt zwischen `minimatch` und `brace-expansion`. Fuenf
  der acht Restmeldungen haengen daran, alle mittel.
- Express 5 und zod 4 bleiben offen, siehe Bewertung im Commit.

Geprueft: Gesamttestlauf 439 gruen, Build sauber, Upload mit gueltigem PDF,
getarntem ZIP, Ueberlaenge, Abruf, fehlender Anmeldung und fremdem Konto
durchgespielt.

## v1.54.0 — Eine Rundmail, die zu einer bestimmten Zeit hinausgeht

Bisher konnte eine Rundmail nur sofort raus. Für "Montag um 9" hieß das:
Montag um 9 selbst davorsitzen. Eine Mail an alle ist aber genau die Sorte
Nachricht, die man abends in Ruhe schreibt und morgens verschickt haben will.

- Versand planen statt nur sofort senden. Ein Plan ist zuerst ein Entwurf
  und geht nie von allein raus — auch nicht, wenn sein Zeitpunkt vorbei ist.
  Das ist der Unterschied zwischen einem geplanten Versand und einer Falle.
- Beim Freigeben muss die Empfängerzahl bestätigt werden, die du gesehen
  hast. Zwischen Schreiben und Freigeben können Leute dazugekommen sein oder
  ihre Einwilligung widerrufen haben; wer "an 412" freigibt, soll nicht an
  530 verschicken.
- Abbrechen bis zur letzten Minute. Ein laufender Versand lässt sich nicht
  zurückholen, der Rest bleibt stehen.
- Versand in Portionen mit mitgeschriebenem Stand: Bricht der Lauf ab, macht
  der nächste dort weiter und schreibt niemanden zweimal an.
- Ein Plan, dessen Zeitpunkt mehr als sechs Stunden zurückliegt, geht gar
  nicht mehr raus. Eine Ankündigung "ab Montag", die am Donnerstag ankommt,
  weil ein Dienst stand, ist schlimmer als keine.
- Der Zeitpunkt ist ein absoluter Zeitstempel, die Oberfläche rechnet aus der
  Ortszeit um. Der Server läuft in UTC, und "9 Uhr" meint das nie.
- Migration 0047, neuer Job alle fünf Minuten.

Beim Bauen gefunden: "Entwurf verwerfen" setzte den Entwurf wieder auf
Entwurf, tat also nichts. Drei Lagen — läuft schon, freigegeben, Entwurf —
brauchen drei Ergebnisse.

## v1.53.0 — Wie oft gefragt wird, entscheidet der Gefragte mit

Gregor schrieb: "Alle 14 Tage ist mir allerdings zu häufig. Ich schlage vor,
die Verfügbarkeit alle 8-12 Wochen abzufragen … Falls sich die Kadenz nicht
anpassen lässt, melde ich mich von diesen Mails ab."

Die vierzehn Tage standen seit dem ersten Tag in der Datei und hatte nie
jemand geprüft. Die Drohung ist die ernstere Hälfte: Ein Experte ohne
bestätigte Verfügbarkeit ist einer, den man keinem Kunden vorlegt. Eine zu
häufige Frage kostet also genau das, was sie sichern soll.

- Der Grundtakt ist jetzt 56 Tage statt 14. "Ausgebucht" bekommt das
  Anderthalbfache, der Deckel ist das Doppelte (mindestens 90 Tage).
- Jeder kann für sich 4, 8 oder 12 Wochen wählen — ohne Anmeldung, auf
  derselben Seite, die er aus der Erinnerungsmail ohnehin öffnet. Jeder
  Schritt dazwischen wäre einer, nach dem stattdessen die Abmeldung kommt.
- Die Mail sagt selbst, wie oft sie kommt und wie man das ändert.
- Du kannst den Takt in der Expertenakte setzen und zurücknehmen. Wer ihn
  gesetzt hat, steht dabei.
- Migration 0046.

Beim Anheben ist mir ein Fehler unterlaufen, den die Tests gefunden haben:
Die Datumsregel aus v1.33.0 nahm den späteren von Vorlauf und Grundtakt. Bei
14 Tagen war das harmlos, bei 56 kippt es — wer "verfügbar ab in 30 Tagen"
meldet, wäre erst 26 Tage nach diesem Datum gefragt worden. Die Mindestruhe
hängt jetzt nicht mehr am Grundtakt.

Die Umstellung ist keine Pause: Wer heute auf zwölf Wochen stellt, hat nicht
ab heute Ruhe, sondern zwölf Wochen ab seiner letzten Bestätigung.

## v1.52.0 — Niemand erfährt seine Absage aus einer Tabelle

Patrick Scheerer schrieb: "im System steht mittlerweile eine Absage, was sehr
schade wäre." Er hatte recht, und die Reihenfolge war falsch. Ein Kandidat in
der Pipeline auf "abgelehnt" zu setzen änderte den Stand und schickte nichts.
Der Kandidat las die Absage in seiner eigenen Projektliste, bevor ihm jemand
geschrieben hatte.

- Beim Wechsel auf "abgelehnt" fragt die Oberfläche nach: Absage schicken,
  etwas ergänzen, oder selbst absagen. Der Text steht vollständig da, bevor
  du klickst. Von allein geht nichts raus.
- Solange die Absage nicht verschickt ist, zeigt die Projektliste des
  Kandidaten "In Prüfung" statt "Absage". Nicht geschönt, sondern genau die
  Lage: Die Entscheidung ist intern gefallen, mitgeteilt wurde sie nicht.
- Eigene Mailvorlage für den Pipeline-Weg. Die bestehende behauptet, der
  Kunde habe sich für jemand anderen entschieden — aus der Pipeline weiß das
  niemand, also steht es dort auch nicht.
- Das Dashboard führt jetzt beide Quellen offener Absagen zusammen, die aus
  dem Profilvorschlag und die aus der Pipeline. Doppelte zählen einmal.
- Beide Wege zum Statuswechsel (Projektakte und Funnel-Board) fragen gleich.
  Es darf nicht vom Klickweg abhängen, ob jemand etwas hört.
- Migration 0045, neue Datei `utils/kandidatenabsage.js` als einzige Stelle
  für beide Absagewege.

Der Nebeneffekt des Zurückhaltens ist gewollt: Eine Absage, die der Kandidat
nicht sieht, steht dir auf dem Dashboard und geht dir auf die Nerven, bis du
sie schreibst.

## v1.51.0 — Wurde der Link überhaupt geöffnet?

"Verschickt vor drei Tagen, nie aufgerufen" ist etwas anderes als "zweimal
gelesen, keine Reaktion". Im ersten Fall liegt die Mail im Spam oder im
falschen Postfach, im zweiten überlegt jemand noch. Zwei Lagen, zwei
Reaktionen — und bisher sahen beide gleich aus.

- Jeder Profilvorschlag zählt seine Aufrufe und merkt sich, wann er zuerst
  und wann zuletzt geöffnet wurde. In der Projektakte steht das beim Weg,
  über den er verschickt wurde, mitsamt "seit X Tagen nicht geöffnet".
- Der Terminknopf führt über `/api/konfig/termin` und leitet von dort auf die
  Termin-App in Phalanx OS weiter. Dabei wird gezählt, von welcher Seite aus
  geklickt wurde (Kopfzeile, Anmeldung, Partnerseite, Kapitalpartner).
- Im Bericht ein Abschnitt "Terminknopf": Klicks gesamt, je Monat, angemeldet
  gegen anonym, Herkunft.
- Migration 0044: Spalten an `vorlagen`, neue Tabelle `klicks`.

Bewusst mager gezählt: keine IP-Adresse, kein Browserkennzeichen, keine
Sitzung. Das wäre eine Beobachtung des Kunden, und dafür gibt es weder Anlass
noch Erlaubnis. Für die Frage "hat er reingeschaut" reicht ein Zähler. Und
wenn das Zählen scheitert, wird trotzdem weitergeleitet — ein kaputter Zähler
darf niemanden am Terminieren hindern.

## v1.50.0 — Der Terminknopf zeigt auf die eigene Termin-App

Calendly ist durch die Termin-App in Phalanx OS abgelöst. Der Knopf „Termin vereinbaren", der auf jeder Außenseite und im Kopf der Anwendung steht, zeigte aber weiter dorthin.

- Die Adresse kommt jetzt vom Server statt aus dem gebauten Bündel und lässt sich über `TERMIN_URL` ändern, ohne neu zu bauen. Der Link enthält einen Token, der irgendwann ein anderer ist, und ein Wert, den man nur durch einen neuen Build ändern kann, ändert irgendwann niemand mehr.
- Ohne Angabe zeigt er auf die Termin-App in Phalanx OS.
- Nur `http` und `https` kommen durch. Ein falsch gesetzter Wert soll den Knopf nicht in etwas verwandeln, das beim Klick etwas anderes tut als zu öffnen.
- Ist der Server kurz nicht erreichbar, greift der bekannte Wert. Ein fehlender Terminknopf wäre schlimmer als ein leicht veralteter.

Die neue Route `/api/konfig` ist ohne Anmeldung erreichbar, denn der Terminknopf steht auch auf der Anmeldeseite. Dort steht nur, was ohnehin jeder sieht, der auf den Knopf klickt.

## v1.49.0 — Der Kunde antwortet, und der Kandidat erfährt es

Etappe C der Vermarktungsstrecke. Der Kunde kann jetzt im Weblink reagieren, ohne Konto, unter demselben Link wie die Übersicht.

**Drei Antworten:** kennenlernen, merken, passt nicht.

„Merken" gibt es, weil die Wirklichkeit so aussieht: Jemand liest drei Profile, findet zwei brauchbar und will vergleichen. Ohne diese Stufe klickt er gar nichts, und dann weißt du nichts. Eine Einladung bringt den Kandidaten in der Pipeline auf „im Gespräch", merken ändert nichts, denn er liegt ja weiter beim Kunden.

**Eine Absage geht nicht automatisch hinaus.** Zwischen der Entscheidung des Kunden und der Nachricht an den Kandidaten liegt oft ein Gespräch, das du noch führst, und eine Absage, die du nicht kommen sahst, lässt sich schwer zurückholen. Sie wartet deshalb auf dem Dashboard auf deinen Klick, mit der Zahl der Tage daneben: Eine Absage, die zwei Wochen liegt, ist schlimmer als eine schnelle.

- **Der Grund des Kunden bleibt im Haus.** „Zu teuer" hilft dem Kandidaten nicht und schadet der Beziehung zum Kunden, wenn es die Runde macht. Du siehst ihn, der Kandidat nicht.
- Die Absage selbst ist kurz und ohne Scheingrund. „Wir haben uns für ein Profil mit näherer Branchenerfahrung entschieden" ist eine Erfindung, wenn man es nicht weiß, und jeder Interim Manager hat genug davon gelesen.
- Fehlt die Mailadresse, steht das da, statt eine Mail ins Leere zu schicken. Mit „habe ich selbst erledigt" kommt der Fall aus der Liste.
- Du bekommst eine Nachricht, sobald der Kunde etwas tut, aber nur bei einer echten Änderung. Ein zweiter Klick auf dasselbe ist keine Nachricht wert. Schlägt der Versand fehl, bleibt die Reaktion trotzdem gespeichert.
- Nach einer verschickten Absage kann der Kunde nicht mehr allein umentscheiden: Dem Kandidaten wurde abgesagt, und das wieder einzusammeln geht nur im Gespräch.

## v1.48.0 — Ein Weg weniger, ein Weg mehr

**Der alte Freigabe-Weg ist raus.** Neben „Profile vorlegen" stand in der Pipeline noch „Für Kunden freigeben" aus v1.8.0. Zwei Wege zum selben Ziel sind einer zu viel, und der neue hat sich bei einem echten Kunden bewährt. Bestehende Freigaben gelten weiter und werden weiter angezeigt, neue entstehen hier nicht mehr.

**„Zu assoziiertem Partner machen" ist dazugekommen,** in der Expertenakte neben der Umwandlung zum Kapitalpartner. Der Anlass war ein Corporate-Finance-Berater mit großem Netzwerk: kein Interim Manager, also kein Expertenprofil, und auch kein Kapitalpartner, denn dieses Verzeichnis führt Finanzierer, und er gibt kein Kapital, sondern vermittelt es.

- Der Kontakt kommt ins Partnerverzeichnis und aus der Interim-Ansprache, mit Grund im Vermerk. Der Datensatz bleibt, wie bei der Kapitalpartner-Umwandlung.
- Firma und LinkedIn-Profil wandern mit, denn bei einem Partner ist das Netzwerk der Gegenstand.
- Fehlt die Mailadresse, wird das gesagt statt stillschweigend etwas einzutragen, das wie eine Adresse aussieht und irgendwann angeschrieben wird.
- Die Herkunft bleibt am Partner vermerkt, aber ohne Fremdschlüsselzwang: Ein Partner soll nicht verschwinden, weil jemand seinen alten Expertendatensatz aufgeräumt hat.

## v1.47.2 — Eine gesetzte Variable galt als fehlend

In Railway lag bereits `PHALANX_OS_SYNC_KEY`. Mein Code suchte aber nur `PHALANX_OS_API_KEY` und meldete den Projektabgleich als nicht eingerichtet. Eine gesetzte Variable stand neben einer scheinbar fehlenden, und beides war dieselbe Sache.

- Beide Namen werden gelesen, `PHALANX_OS_API_KEY` zuerst. Dich denselben Wert zweimal eintragen zu lassen wäre eine Fehlerquelle: Beim Wechseln erwischt man eine Kopie und wundert sich über die andere.
- Die Verwaltungsseite zeigt jetzt, unter welchem Namen der Schlüssel gefunden wurde, und meldet den Projektabgleich getrennt von der Anmeldung. Er hat einen eigenen Schlüssel und läuft unabhängig.

## v1.47.1 — 210 EUR am Tag für einen Geschäftsführer

Auf der ersten echten Vorlage stand „210 EUR" als Tagessatz eines Interim-Geschäftsführers. Im Profil waren 175 hinterlegt, gemeint als Stundensatz. Mit 20 Prozent Aufschlag wurden daraus 210 EUR am Tag, und das ging so zum Kunden.

Zwei Dinge gingen schief, und das zweite ist das schlimmere.

- **Der Wunschsatz wurde nicht verwendet.** Der Kandidat hatte in seiner Rückmeldung 1.400 EUR genannt, erhoben seit v1.44.0, und beim Vorlegen schlicht ignoriert. Jetzt zählt er zuerst: Er ist die aktuellste Angabe und die einzige, die im Wissen um diese Aufgabe gemacht wurde.
- **Eine unmögliche Zahl ging ungeprüft hinaus.** Ein Tagessatz unter 400 oder über 6.000 Euro ist für einen Interim Manager kein Angebot, sondern ein Tippfehler, den jeder Leser sofort erkennt, nur unser System eben nicht. Solche Werte werden jetzt gemeldet statt verwendet, und im Profil steht „auf Anfrage". Lieber keine Zahl als eine, die das Angebot entwertet.
- Die Meldung kommt beim Zusammenstellen, also bevor die Vorlage hinausgeht, und benennt Person und Vermutung.
- Der Satz lässt sich in der Vorlage **in Euro korrigieren**, nicht nur in Cent. So denkt man darüber, und die Umrechnung gehört nicht in den Kopf des Benutzers.

**Dazu die Spesen.** Es stand nur „zzgl. USt" da. Der Kandidat hatte ausdrücklich „zzgl. Reisekosten" gesagt, und bei einem Einsatz vor Ort ist das leicht ein Fünftel der Rechnung. Der Hinweis wird jetzt aus der Rückmeldung gelesen, steht am Profil in Web und PDF und lässt sich ändern. Als Text, denn „zzgl. Reisekosten", „inkl. Reisekosten" und „Anfahrt pauschal 250 EUR" sind drei verschiedene Abmachungen, die sich nicht in ein Häkchen pressen lassen.

Ein Kunde, der nach Vertragsschluss von Reisekosten erfährt, fühlt sich übervorteilt, auch wenn alles rechtens war.

## v1.47.0 — Drei Wege zum Kunden, und keiner ist der Hauptweg

Bisher gab es einen Weg: freigeben, Link kopieren. Das passt, wenn die Anfrage per Mail kam. Kam sie über LinkedIn, braucht man nur den Link und hat gar keine Mailadresse. Kam sie im Gespräch, will man ein PDF anhängen.

Jetzt stehen alle drei nebeneinander:

- **Link.** Entsteht ohne jede Empfängerangabe und wird gleich in die Zwischenablage gelegt. Zum Weitergeben über LinkedIn, im Chat, wie man will.
- **PDF.** Alle Profile in einem Dokument, je eines auf einer Seite. Auch im Entwurf abrufbar, denn man will sehen, was der Kunde bekäme, bevor man es freigibt. Öffentlich bleibt ein Entwurf unsichtbar.
- **Mail.** Direkt aus dem System, mit Link im Text und PDF im Anhang. Manche öffnen keinen Link, aber jeder öffnet einen Anhang, und umgekehrt genauso. Beides zu schicken kostet nichts.

Dazu: **Die Empfängerfelder sind jetzt erkennbar freiwillig.** Eine Pflichtangabe für einen Fall, den es oft nicht gibt, wäre eine Hürde ohne Nutzen. Der Name dient der Anrede, die Mailadresse nur dem Direktversand.

Ein Entwurf wird beim Versand automatisch freigegeben. Eine Mail zu schicken und den Link darin dann nicht gelten zu lassen, wäre der sicherste Weg zu einem verärgerten Kunden.

## v1.46.0 — Lesbar, und eine Navigation statt einer Aufzählung

Zwei Dinge aus der Praxis, eines davon teuer.

**Die Antwortseite war nicht lesbar.** Michael Philipp schrieb, auf seinem MacBook sei die Schrift so hell, dass er die Texte kaum entziffern konnte, auch das Antwortfeld. Es lag nicht an seinem Gerät: Die Seite benutzt `.card`, die Farbregeln galten aber nur für `.auth-card`. Also griff die helle Standardregel, und graue Schrift stand auf dunkelblauem Grund. Er hat abgesagt, und wir wissen nicht, ob er die Anforderungen überhaupt lesen konnte.

- Die Textfarben hängen jetzt am Container und nicht an einzelnen Bausteinen. Jeder Text auf dunklem Grund ist hell, egal in welchem Kasten er steht, und auch einer, den jemand in zwei Jahren ergänzt.
- Listen und Tabellenzellen waren auch auf der Bühne nie erfasst. Das war dieselbe Lücke, nur an anderer Stelle.

Das ist der dritte Fehler dieser Art nach v1.38.1 und v1.41.1. Die Ursache war jedes Mal dieselbe: eine Farbe, die an einem Baustein klebt statt am Grund, auf dem er steht.

**Achtzehn Navigationspunkte sind keine Navigation**, sondern eine Aufzählung. Man findet darin nur, was man schon kennt, und übersieht den Rest. Jetzt sechs Einträge:

- Netzwerk (Experten, Ansprache, Suche, Skills)
- Geschäft (Anfragen, Projekte, Funnel, Kunden)
- Partner (Assoziierte Partner, Kapitalpartner)
- Abrechnung, Bericht als eigene Punkte, weil man sie täglich braucht
- Verwaltung (Kommunikation, Mailvorlagen, Adressen, Phalanx OS, Protokoll, Mandanten)

Gegliedert nach der Reihenfolge, in der das Geschäft entsteht, nicht nach technischer Verwandtschaft. Unter jedem Punkt steht eine Zeile, was dort zu finden ist, damit man auch findet, was man noch nicht kennt. Aufgeklappt wird per Klick: Ein Menü, das sich beim Überfahren öffnet, klappt auch auf, wenn man woanders hin will.

## v1.45.1 — Der Funnel kennt die neuen Stufen

Mit v1.44.0 kamen vier Stufen dazu (angefragt, hat zugesagt, abgesagt, beim Kunden). Der Server kannte sie, der Funnel nur ihre Namen nicht, und zeigte deshalb vier Spalten ohne Überschrift.

- Die vier Stufen sind nachgetragen, in der Spaltenansicht, im Auswahlfeld und in der Conversion-Zeile, die jetzt die Strecke zeigt, die tatsächlich läuft.
- Abgesagt und abgelehnt stehen bewusst nicht in der Kette: Das sind Ausgänge und keine Zwischenstufen.
- Auch die Expertenansicht kannte sie nicht. Dort stehen sie aus seiner Sicht: „Dein Profil liegt beim Kunden" statt „vorgelegt".
- Damit das nicht wieder passiert, gibt es einen Rückfall: Eine unbekannte Stufe bekommt ihren technischen Namen lesbar gemacht, statt gar nichts zu zeigen. Eine leere Überschrift sieht aus wie ein Fehler, ein ungewohntes Wort nur ungewohnt.

## v1.45.0 — Wer steckt gerade wo

Die Pipeline zeigt ein Projekt mit seinen Kandidaten. Diese Ansicht dreht es um: ein Mensch und seine laufenden Projekte. Das ist die Frage, die man sich stellt, wenn jemand anruft, und bisher musste man dafür jedes Projekt einzeln aufmachen.

- Neu auf dem Dashboard: fünf Zahlen (warten auf Antwort, haben zugesagt, beim Kunden, im Gespräch, im Einsatz) und darunter die Namen mit ihren Projekten.
- **Sortiert nach Handlungsbedarf, nicht nach Namen.** Oben steht, wo etwas liegen bleibt: eine überfällige Anfrage, eine Zusage, die seit Tagen auf das Vorlegen wartet. Eine alphabetische Liste liest man einmal und nie wieder.
- Der nächste Schritt steht im Klartext daneben: „wartet seit 10 Tagen, Frist ist um", „hat vor 5 Tagen zugesagt, noch nicht vorgelegt".
- **Eine liegengebliebene Zusage gilt als dringend.** Das ist der teuerste Zustand im ganzen Ablauf: Der Mensch wartet, und irgendwann nimmt er etwas anderes.
- Wer in mehreren Projekten läuft, steht einmal da, mit allen Projekten. Wer im Einsatz ist, auch, denn das ist die wichtigste Information über einen Interim Manager überhaupt.
- Dieselbe Übersicht steht in der Expertenakte, für den Einzelfall.
- Zwei Sammelabfragen für alles, nicht zwei je Person. Diese Liste wächst mit dem Bestand, und genau dieser Fehler ist hier schon zweimal passiert.

Nebenbei: Der Statuswechsel setzt jetzt auch bei der Kandidatenanfrage den Zeitstempel der Stufe. Ohne ihn hätte „seit X Tagen" das Alter der Zeile gezeigt statt das des Zustands.

## v1.44.0 — Eine Liste, und die Kandidaten werden zuerst gefragt

Zwei Korrekturen, eine davon an meinem eigenen Bau von gestern.

**Die Pipeline ist die Liste.** In v1.43.0 stand darunter eine zweite Auswahl mit denselben Menschen zum Ankreuzen. Das war ein Baufehler. Wer in der Pipeline steht, ist ausgewählt; was man mit der Auswahl macht, steht jetzt darüber: anonym anfragen oder Profile vorlegen.

**Der Status bildet die ganze Strecke ab**, nicht nur ihr Ende: vorgeschlagen, angefragt, hat Interesse (oder abgesagt), beim Kunden, im Gespräch, Angebot, besetzt. Die Reihenfolge ist eine Richtung, kein Zwang: Wer jemanden ohne Vorabfrage direkt vorlegen will, kann das.

**Die Kandidatenanfrage, immer anonym.** Vor dem Vorlegen wird gefragt: Interesse, und ab wann. Das spart die peinlichste Lage im Geschäft, nämlich ein vorgelegtes Profil, dessen Inhaber gerade woanders unterschrieben hat.

- **Der Kandidat erfährt nicht, wer der Kunde ist.** Keine Geheimniskrämerei, sondern die Geschäftsgrundlage: Wer weiß, wer sucht, kann direkt anrufen.
- Geprüft wird gegen die **tatsächlich bekannten Namen**, also die aus der Anfrage, aus erstellten Vorlagen und vom eingetragenen Kunden. Steht einer davon in der Projektbeschreibung, geht gar nichts hinaus, und die Meldung sagt, in welchem Feld er steht. Lieber eine Fehlermeldung als eine Mail, die das Geschäft kostet.
- Der Kandidat antwortet **ohne Login** unter seinem Link. Die Alternative wäre gewesen: erst anmelden, dann antworten. Die Hälfte hätte das Passwort nicht zur Hand gehabt, und eine ausgebliebene Antwort sieht aus wie Desinteresse.
- Verfügbarkeit als **Text, nicht als Datum**. „Ab Mitte November" und „sofort, aber nur drei Tage" sind Antworten, die ein Datumsfeld zerstören würde.
- Eine Erinnerung nutzt denselben Link. Ein zweiter Token würde den ersten entwerten, und manche antworten auf die erste Mail eine Woche später.
- Wer abgesagt hat, wird vor dem Vorlegen benannt. Ein abgesagtes Profil vorzulegen kostet beim Kunden mehr, als es bringt.

## v1.43.0 — Profile vorlegen, ohne Umweg über eine Freigabe

Der Weg zum Kunden führte über eine Freigabe je Profil. Das war für Kunden mit Portalzugang gedacht und hieß missverständlich: Freigegeben wurde nie ein Klarname, sondern ausgewählt, wer vorgelegt wird. Für einen Vermittler, der nie ein Konto anlegt, war der Weg schlicht falsch.

Eine **Vorlage** ist jetzt das, was es im Geschäft auch ist: eine Auswahl von Profilen zu einer Anfrage, mit Satz, Einschätzung und einem Link, den man weitergeben kann. Sie funktioniert mit und ohne Portal.

- **Anonymes Kurzprofil** aus Lebenslauf und Skills, bei jedem Experten einmal erzeugt und danach pflegbar. Rolle, Stationen ohne Firmennamen, Schwerpunkte. Ein überarbeiteter Text wird nie automatisch überschrieben, sonst würde ihn niemand überarbeiten.
- **Tagessatz mit Aufschlag**, Standard 20 Prozent, je Empfänger hinterlegbar und beim Erstellen überschreibbar. Der Einkaufssatz verlässt das Haus nicht.
- **Einschätzung je Profil**, ein bis zwei Sätze auf die konkrete Anfrage bezogen, vor dem Versand änderbar.
- **Die Lücken stehen mit da.** Was eine Anforderung nicht belegt, wird benannt. Ein Kunde, der die Lücke selbst findet, traut der Vorlage beim nächsten Mal nicht mehr.
- **Weblink ohne Konto**, dazu ein One-Pager je Profil als DIN A4 und alle Profile in einem PDF, im Haus-Look.
- **Alles wird beim Erstellen eingefroren.** Ändert ein Experte danach Profil oder Satz, ändert sich die verschickte Vorlage nicht. Eine Unterlage, die sich nachträglich wandelt, ist keine Unterlage, und bei einem Tagessatz wäre das ein echtes Problem.
- Die Prüfung auf Klardaten läuft gegen die echten Daten der jeweiligen Person, nicht gegen eine erfundene Liste. Hält sich das Sprachmodell nicht an die Regel, wird sein Text verworfen und das Profil aus den Feldern gebaut, statt den Namen herauszuschneiden: Ein Text mit einer Lücke liest sich kaputt.

Das ist die erste von vier Etappen. Es folgen: Vorabfrage bei den Kandidaten, Reaktionen des Kunden samt Absagenachricht, und die Terminfindung gegen den Kalender.

## v1.42.1 — Die Expertenliste lädt wieder

Die Liste blieb bei „Laden…" stehen. Sie holte Tagessätze und Lebenslauf je Person einzeln, und zwar für alle gleichzeitig: bei 780 Profilen über 1.500 Abfragen auf einmal. Der Verbindungspool hat zehn Verbindungen, der Rest wartete, und ab einer bestimmten Bestandsgröße kam die Antwort nie.

- Zwei Sammelabfragen für alle statt zwei je Person.
- Die Skills werden einmal vorsortiert statt für jedes Profil neu durchsucht. Bei 780 Profilen und einigen tausend Skills war das quadratisch.

Genau dieser Fehler war in den Kennzahlen schon einmal behoben worden, in der Liste aber übersehen. Solche Stellen fallen nicht beim Bauen auf, sondern erst, wenn der Bestand wächst.

## v1.42.0 — Projektanfragen einlesen

Anfragen kommen in jedem Format: als Rundmail eines Personaldienstleisters mit Feldern und Aufzählungen, als formlose Mail eines Endkunden, als Dreizeiler aus einem Telefonat. Bisher hieß das, jede von Hand in ein Projekt zu übertragen. Jetzt reicht Einfügen oder Hochladen.

Der Ablauf hat bewusst drei Schritte statt einem: **lesen, prüfen, übernehmen.** Ein einziger Knopf wäre schneller und einmal im Monat peinlich, denn eine schief gelesene Anfrage sieht genauso ordentlich aus wie eine richtig gelesene.

- **Regeln zuerst, Sprachmodell danach.** Referenznummer, Datum, Dauer und Auslastung liest ein regulärer Ausdruck zuverlässiger als jedes Modell. Das Modell kommt für das, was Bedeutung braucht: worum es geht, was Pflicht ist und was wünschenswert. Fällt es aus, entsteht trotzdem ein brauchbarer Entwurf.
- **Was nicht dasteht, wird nicht erfunden.** Fehlende Angaben stehen als Lücke da. Besonders der Tagessatz: Die meisten Anfragen nennen keinen, und eine erfundene Zahl wäre schlimmer als ein leeres Feld, weil sie aussieht wie eine Information. „Budget: 2026" ist eine Jahreszahl und kein Satz.
- Der **Rohtext bleibt gespeichert**. Wenn in vier Wochen jemand fragt, ob da wirklich „WP-Examen" stand oder ob die Maschine das hinzugedichtet hat, ist die Antwort nachlesbar.
- Dieselbe **Referenz ein zweites Mal** wird bemerkt. Entweder ist die Suche neu aufgelegt, oder der Vermittler schickt die Rundmail erneut.
- **Abgelehnte Anfragen bleiben stehen, mit Grund.** Wenn dreimal „passt nicht zum Pool" dasteht, weißt du, welcher Vermittler dich falsch einsortiert hat.
- Suchbegriffe werden abgeleitet und beim Übernehmen angelegt. Bei einer Anfrage aus fremder Nische entstehen neue Begriffe, und das ist richtig: Beim nächsten Mal findet das Matching mehr.
- Eingang per Einfügen, PDF, Word oder Textdatei. Word wird über das bereits vorhandene jszip ausgepackt, ohne neue Abhängigkeit.

Angeschrieben wird weiterhin niemand automatisch. Erst entsteht das Projekt, dann siehst du die Treffer.

## v1.41.1 — Links führen dorthin, wo sie hinzeigen

Der LinkedIn-Link in der Expertenakte führte zurück in die eigene Anwendung. Gespeichert ist dort `linkedin.com/in/jemand`, ohne `https://`, und einen solchen Wert hält der Browser für einen relativen Pfad: Aus dem Klick wurde `experts.phalanx.de/admin/experten/linkedin.com/in/jemand`.

- Eine Funktion für alle Profil- und Webadressen, die das Schema ergänzt, wenn es fehlt, und ein vorhandenes stehen lässt.
- Es gab dafür schon drei verschiedene Schreibweisen an anderen Stellen, und eine davon hätte bei einer Adresse mit Schema `https://https://…` erzeugt. Ausgerechnet die Expertenakte hatte gar keine. Jetzt überall dieselbe.
- Nur `http` und `https` kommen durch. Ein gespeichertes `javascript:` landet in keinem Link, auch wenn das niemand absichtlich einträgt.

## v1.41.0 — Adressen in Feldern statt in einem Textfeld

Die Anschrift lag bisher in einem freien Objekt, mit der Hausnummer irgendwo in der Straße. Damit lässt sich nicht nach Ort gruppieren, nicht sauber adressieren und nichts mit Phalanx OS abgleichen. Jetzt gibt es acht Felder, und zwar dieselben, die Phalanx OS und CapitalMatch führen: `strasse`, `hausnummer`, `adresszusatz`, `plz`, `ort`, `land`, `adresse_quelle`, `adresse_am`.

Drei Entscheidungen, die man leicht falsch trifft:

- **`plz` ist Text, keine Zahl.** Als Zahl wird 01067 zu 1067, und Dresden liegt dann nirgends.
- **`hausnummer` ist Text, keine Zahl.** „28a", „3-5" und „7 b" sind keine Zahlen, und genau die kommen vor.
- **`land` sind zwei Zeichen nach ISO-3166-1.** „Deutschland", „deutschland" und „GER" sind drei Schreibweisen desselben Landes, und wer sie zulässt, sortiert hinterher drei Gruppen.

Die **Anzeigezeile wird gerechnet, nicht gespeichert**: Straße mit Hausnummer, Zusatz, Postleitzahl und Ort, das Land nur bei ausländischen Anschriften. Eine gespeicherte Anzeigezeile ist am Tag nach der ersten Korrektur falsch, und niemand sieht es.

**Vorhandene Adressen werden nicht automatisch zerlegt.** Es gibt einen Vorschlagslauf mit Trockenlauf: Er zeigt erst, was herauskäme, und legt dann Vorschläge ab, die ein Mensch bestätigt. Sicher sind nur eindeutige Fälle. Gemeldet werden: fehlende Hausnummer, Postfach, mehrere Postleitzahlen in einem Feld, ausländisches Format, Ziffern im Straßennamen („Straße des 17. Juni 135" ist der Fall, an den man nicht denkt). Das Original bleibt in `adresse_roh` stehen, auch nach der Bestätigung: Wenn in einem halben Jahr jemand fragt, was da vorher stand, soll die Antwort nicht „weg" lauten.

Eine falsch zerlegte Adresse sieht ordentlich aus und ist trotzdem falsch, und auf einer Rechnung merkt man das erst, wenn sie zurückkommt. Deshalb gibt es nur zwei Ausgänge, sicher und melden, und kein „wahrscheinlich", das am Ende doch jemand durchwinkt.

**Zur Schnittstelle:** Phalanx OS führt den Bestand. Expert Network liest die Firmenanschrift über den bestehenden Abgleich und schreibt sie nie zurück. Eine drüben geänderte Adresse wird als Vorschlag gemeldet, nicht übernommen, auch nicht in ein leeres Feld: Eine Rechnungsanschrift, die sich von allein ändert, merkt niemand. Nur Firmenanschriften, ausdrücklich privat Markiertes bleibt draußen. Kein Löschen, kein automatisches Zusammenführen.

## v1.40.1 — Sag, was wirklich fehlt

Die Anbindung an Phalanx OS meldete „Discovery fehlgeschlagen (401)". Tatsächlich stand in `PHALANX_OS_BASE_URL` die Rücksprungadresse dieser Anwendung, also fragte ExpertNetwork die Discovery bei sich selbst ab. Mit „401" sucht man an der falschen Stelle, und zwar lange.

- Die Basis-Adresse wird jetzt geprüft, bevor überhaupt jemand gefragt wird. Zeigt sie auf diese Anwendung selbst oder enthält sie einen Pfad, steht genau das da, samt dem, was stattdessen hingehört.
- Die Verwaltungsseite zeigt den Hinweis über den Prüfknöpfen, nicht erst als Ergebnis eines Versuchs.
- Scheitert die Discovery doch, steht die abgefragte Adresse in der Meldung. Ohne sie sieht man nicht, dass die falsche Stelle gefragt wurde.
- Der Projektabgleich aus v1.39.0 nutzt dieselbe Basis und damit dieselbe Prüfung.

Eine Fehlermeldung, die nur den Statuscode nennt, ist eine halbe Fehlermeldung.

## v1.40.0 — Projektabgleich, Stufe 2 und 3: die Stunden

Was in Stufe 1 zugeordnet wurde, wird jetzt übergeben. Auf Knopfdruck und einmal täglich von allein, mit derselben Funktion: Ein zweiter Weg, der dasselbe anders macht, ist ein zweiter Weg, der anders kaputtgeht.

**Zur Form der Zeit, denn hier treffen zwei Welten aufeinander.** Phalanx OS führt Zeiten als Minuten an einem Tag, ExpertNetwork als Tage in einem Monat, weil die Interim-Abrechnung auf Tagessätzen beruht und hier niemand Stundenzettel schreibt. Aus 12,5 Tagen im September wird deshalb **ein** Eintrag über 6.000 Minuten, datiert auf den Monatsletzten, mit der Periode in der Beschreibung. Das sieht drüben grob aus, und das ist Absicht: Die Alternative wäre gewesen, die Tage auf Arbeitstage zu verteilen. Dann stünden in der Projektakte zwölf schöne Einträge, von denen kein einziger stimmt. Zahlen, die genauer aussehen als sie sind, richten mehr Schaden an als grobe Zahlen, denen man die Grobheit ansieht.

- **Wiederholsicher.** `extern_kennung` ist die Zeilennummer des Nachweises und ändert sich nie. Drüben entsteht daraus eine eindeutige `source_ref`, und eine zweimal gesendete Zeile aktualisiert den vorhandenen Eintrag, statt einen zweiten anzulegen. Die Absicherung liegt in der Datenbank der Gegenstelle, nicht in unserem Code: Eine Prüfung im Code lässt sich umgehen, eine Eindeutigkeit in der Tabelle nicht.
- **Ein abgerechneter Eintrag ist unantastbar.** Antwortet Phalanx OS mit 409, wird nichts verändert, der Grund steht am Nachweis und im Protokoll. Eine Rechnung, deren Positionen sich nachträglich ändern, ist schlimmer als eine fehlende Korrektur.
- **Gelöscht wird über die Schnittstelle nichts.** Eine zurückgenommene Zeile geht als null Minuten mit Stornovermerk hinaus. Sonst fehlte in der Abrechnung eine Position, die jemand schon gesehen hat.
- **Kein Klarname, keine Mailadresse, kein Honorarsatz.** Nach drüben geht ein Kürzel aus drei Buchstaben des Vor- und Nachnamens: Martin Schumacher wird MARSCH. Einmal vergeben, bleibt es, auch bei Namenswechsel, denn drüben hängen Zeiteinträge daran. Das Kürzel ist pseudonym, nicht anonym, und das ist nötig: Sonst könnte in der Projektakte niemand mehr sagen, wessen Stunden das sind.
- Die Nutzlast wird **vor jedem Versand** gegen die echten Daten dieses Experten geprüft, nicht gegen eine erfundene Liste. Ein Feld, das jemand in zwei Jahren gutgemeint ergänzt, fällt damit sofort auf, statt still mitzureisen.
- Offene Nachweise gehen nicht hinaus. Was der Experte noch bearbeitet, hat in einer fremden Projektakte nichts verloren.
- Der Tageslauf schickt nur, was sich geändert hat, und ein einzelner Fehlschlag bricht ihn nicht ab.

Offen bleibt bewusst: Tagesgenaue Erfassung. Sollte sie kommen, ändert sich nur der Erzeuger der Nutzlast, die Wiederholsicherheit bleibt wie sie ist.

## v1.39.0 — Projektabgleich mit Phalanx OS, Stufe 1: die Zuordnung

Phalanx OS ist die führende Akte für Projekte, Nummern, Zeiten und Abrechnung. ExpertNetwork führt Experten, Anfragen und Mandate. Was fehlte, war die Verbindung: Ein Mandat gehört fast immer zu einem Projekt, das drüben geführt wird.

Diese Stufe stellt nur die Zuordnung her. Noch werden keine Stunden übergeben. Allein eine saubere Zuordnung ist schon die halbe Miete, und sie lässt sich prüfen, bevor Zahlen fließen.

- Die Projektnummer sitzt **am Mandat**, nicht am Experten. Ein Experte arbeitet im Lauf der Zeit für mehrere Projekte, am Experten wäre die Nummer schon beim zweiten Mandat falsch.
- Ausgewählt statt abgetippt. Die Liste kommt aus Phalanx OS, gruppiert nach Kategorie (Kapitalisierung 10, StartUp 20, Beratung 30, Akademie 40).
- **Abgeschlossene Projekte bleiben wählbar**, gekennzeichnet. Nachträgliche Stunden auf ein abgeschlossenes Projekt kommen vor und sollen nicht daran scheitern, dass das Projekt aus der Auswahl verschwunden ist.
- Beim Speichern wird die Nummer gegen Phalanx OS geprüft. Eine unbekannte Nummer wird abgewiesen und drüben **nicht angelegt**. Wer hier Nummern erfände, hätte am Ende zwei Projektverzeichnisse, die sich widersprechen.
- Projektname, Kategorie und Phase gehören Phalanx OS. Sie werden angezeigt, aber nicht kopiert: Eine Kopie wäre nach der ersten Umbenennung drüben falsch, und niemand würde es merken.
- Konnte nicht geprüft werden, wird nicht gespeichert. Eine ungeprüfte Nummer sieht aus wie eine geprüfte, und genau das wäre das Problem. Der Grund steht am Mandat.
- Lösen geht immer, auch bei gestörter Verbindung. Eine falsche Zuordnung muss man zurücknehmen können.
- Fällt Phalanx OS aus, bleibt die Abrechnung benutzbar. Dann steht nur die Nummer da statt Nummer und Name. Eine Abrechnungsübersicht darf nicht ausfallen, weil ein fremdes System hustet.
- Der Schlüssel (`PHALANX_OS_API_KEY`) steht ausschließlich in der Umgebung, wird nie protokolliert und taucht in keiner Antwort und keiner Fehlermeldung auf. Ein abgelehnter Schlüssel hinterlässt einen Protokolleintrag, denn das ist der Fall, bei dem jemand nachsehen muss.

Getrennt von der Datenpool-Anbindung aus v1.32.0: Der Pool läuft über OIDC mit Client-Geheimnis, der Projektabgleich über einen Bearer-Schlüssel. Zwei Verfahren, zwei Dateien. In einer Datei stünden zwei Arten von Geheimnis nebeneinander, und spätestens beim Protokollieren verwechselt das jemand.

## v1.38.1 — Lesbar auf dunklem Grund

Mit v1.34.0 sind die Außenseiten auf die dunkle Bühne gezogen. Ein paar Stellen hatten ihre Farben aber fest verdrahtet und färbten weiter für hellen Grund. Das Ergebnis war heller Text auf hellem Kasten und dunkelblaue Schrift auf dunkelblauem Grund.

- Der Kasten „Assoziierte Partner" auf der Anmeldeseite hatte seinen hellen Grund fest gesetzt, die Schrift aber von der dunklen Karte geerbt. Er war schlicht nicht zu lesen.
- **Der Einwilligungstext im Einladungsassistenten ebenfalls.** Das war der schwerwiegendste Fall: Ein Text, dem jemand zustimmen soll, muss lesbar sein, sonst ist die Zustimmung keine.
- Die Knöpfe „Mit Phalanx OS anmelden", „Später" im Einladungsassistenten und der Zweitknopf auf der Verfügbarkeitsseite standen in Navy auf Navy.
- Der Sprachumschalter DE/EN zeigte die gerade aktive Sprache dunkel auf dunkel, also genau die, die man sehen wollte.
- Die Zeile „Phalanx GmbH · Impressum · Datenschutz" stand rechts neben der Anmeldekarte statt darunter. Die Fläche war als Reihe gesetzt, und die Fußzeile ist ein Geschwister der Karte.
- Überschriften auf der Kundenregistrierung und der Kapitalpartnerseite waren aus demselben Grund unsichtbar.

Statt weiter Farben in einzelne Bausteine zu schreiben, gibt es jetzt drei Klassen, die hell und dunkel beide kennen: `hinweis-kante`, `lesetext` und `btn-zweitrangig`. Neue Seiten erben das, ohne dass jemand daran denken muss.

## v1.38.0 — Der Bericht: was über die Zeit passiert

Jeder Bereich hatte seine eigenen Zahlen. Das Dashboard den Pool, das Ansprache-Cockpit den Trichter, die Abrechnung den Umsatz. Was fehlte, war der Blick über die Zeit. Ob ein Netzwerk wächst, sieht man nicht an einem Stichtag, sondern an der Reihe der Monate.

- Neuer Bereich „Bericht" mit vier Ebenen in der Reihenfolge, in der das Geschäft entsteht: Netzwerk (wer kommt dazu), Ansprache (wer wird angesprochen, wer antwortet), Nachfrage (Anfragen, vorgelegte Profile, Rückmeldungen), Geschäft (Mandate, Umsatz, Marge).
- Zeitraum frei wählbar bis 24 Monate zurück, ohne Angabe die letzten sechs Monate.
- Verglichen wird der letzte volle Monat gegen den davor. Der laufende Monat taugt nicht zum Vergleich, er ist ja noch nicht vorbei.
- **Nullen bleiben stehen.** Ein Monat ohne Mandat ist ein Ergebnis und keine Lücke, die man verstecken müsste. In der Aufbauphase ist eine ehrliche Null aussagekräftiger als eine geschönte Kennzahl, und der Bericht sagt das auch so.
- Der Bericht als einseitiges PDF im Haus-Look, passend zu den Belegen aus v1.23.0. Ein Bericht, den man nicht in zwei Minuten überblickt, wird nicht gelesen.
- Storniertes bleibt draußen, Gutschriften an Experten gelten als Auszahlung, die Differenz ist die Marge. Alle Beträge in Cent, wie überall.
- Rechnung und Darstellung sind getrennt: `baueBericht()` ist eine reine Funktion, die JSON-Route und PDF-Export gemeinsam nutzen. So kann keine Ansicht andere Zahlen zeigen als die andere.
- Zeitzonen: Monate werden in Ortszeit gebildet. Über `toISOString` gerechnet rutscht der Monatserste in jeder Zeitzone östlich von UTC in den Vormonat, und dann steht ein Ereignis vom 1. Oktober im September. Bei einem Monatsbericht ist das genau der Fehler, den niemand bemerkt und der trotzdem alle Zahlen verschiebt.

## v1.37.0 — Die Nachfrageseite: Kunden verwalten

Beim Blick in den Bestand fiel etwas auf, das niemandem auffallen konnte, solange sich kein Kunde registrierte: Ein Kundenkonto entsteht mit `is_approved = false`, und das Kundenportal weist es genau deshalb ab. Freigeben ließ es sich nirgends. Wer sich angemeldet hätte, wäre auf unbestimmte Zeit ausgesperrt gewesen.

- Neuer Bereich „Kunden" mit Verzeichnis und Akte. Bisher gab es Kundenkonten, Kundenprofile, Kundenprojekte und Kundenrechnungen, aber keine Stelle, an der man seine Kunden sieht.
- **Freigabe und Sperre**, der Teil der komplett fehlte. Beim Freischalten bekommt der Kunde eine Nachricht, denn er wartet darauf.
- Wer wartet, steht ganz oben: auf der Kundenseite, auf dem Dashboard und als Mail ans Büro, sobald sich jemand registriert.
- Die Akte bündelt, was verstreut lag: Stammdaten und Ansprechpartner, eingereichte Anfragen, vorgelegte Profile samt Rückmeldung des Kunden, laufende Mandate und gestellte Rechnungen mit Umsatz und offenem Betrag.
- Beträge bleiben durchgehend in Cent und werden erst für die Anzeige umgerechnet.
- Stammdaten lassen sich pflegen, wenn am Telefon etwas Neues gesagt wird.
- Route `/api/kunden`, Test `v137.test.js`, darunter der ganze Weg von der Registrierung über die Freigabe bis ins Portal.

## v1.36.0 — Die Art.-14-Frist rechnet mit

Die Monatsfrist aus Art. 14 Abs. 3 DSGVO stand bisher nur im Wochenplan. Ein Dokument rechnet aber nicht mit, und 766 Kontakte mit je eigener Frist behält niemand im Kopf.

- Neuer Reiter „Frist" im Ansprache-Cockpit, dazu ein Hinweis ganz oben, sobald etwas ansteht. Angezeigt werden: wie viele informiert sind, wie viele noch offen, wie viele Fristen bereits abgelaufen sind, wann die nächste und die letzte endet, und wie viele Nachrichten je Arbeitstag nötig wären.
- Die Einschätzung rechnet gegen das eingestellte Tagespensum und sagt klar, ob es reicht, knapp wird oder nicht ausgeht. Arbeitstage zählen ohne Wochenenden.
- Wer angeschrieben wurde, gilt als informiert und zählt nicht mehr mit, denn der Datenschutz-Baustein steht in der Nachricht.
- Wenn die Zeit nicht reicht, gibt es den bewussten Verzicht: Kontakte einer Gruppe ansehen und löschen. Das passiert nur nach ausdrücklicher Bestätigung, erfasst nie jemanden mit bereits verschickter Nachricht und erzeugt keinen Eintrag auf der Merkliste. Diese Menschen sind nicht unerwünscht, es fehlt nur die Zeit, und ein späterer Import soll möglich bleiben.
- Die Rechnung trifft bewusst keine Rechtsauskunft und löscht nichts von allein. Beides steht als Hinweis dabei.
- Neue Datei `utils/artikel14.js`, Routen unter `/api/ansprache/frist`, Test `v136.test.js`.

## v1.35.0 — Niemand steht mehr vor der Wand

Anlass war ein Kontakt, der über LinkedIn angesprochen wurde, ein Konto aus dem Einladungs-Upload hatte, aber nie ein Passwort. Auf der Anmeldeseite las er nur „E-Mail oder Passwort falsch". Von den eingeladenen Kontakten geht es 185 Menschen genauso, sobald sie es versuchen.

- „Passwort vergessen" unterscheidet jetzt zwei Fälle: Wer ein Passwort hatte, bekommt weiterhin den Reset-Link. Wer eingeladen wurde und nie eingewilligt hat, bekommt die Einladung, denn nur über sie kommt die Einwilligung zustande. Ein Reset-Link hätte sie übersprungen. Die Antwort nach außen bleibt in beiden Fällen dieselbe, damit niemand herausfinden kann, welche Adressen existieren.
- Die Seite heißt deshalb jetzt „Zugang anfordern" und benennt beide Fälle.
- Auf der Anmeldeseite steht ein dauerhaft sichtbarer Hinweis für Eingeladene, unabhängig von der Eingabe. Auch er verrät nichts über vorhandene Adressen.
- Neue Übersicht in der Expertenliste: wer eingeladen wurde und nicht hineinkommt, sortiert nach Wartezeit, mit Sammelaktion „Einladung erneut senden" für bis zu fünfzig auf einmal. Wer bereits eingewilligt hat, wird übersprungen.
- Ob jemand ein eigenes Passwort hat, wird über das Audit-Log bestimmt und nicht über den Passwort-Hash. Beim Einladen wird ein echter bcrypt-Hash über einen Zufallswert gesetzt, am Hash ist also nichts abzulesen.
- Test `v135.test.js`, darunter der ganze Weg vom Feststecken bis zur erfolgreichen Anmeldung. Dazu ein zeitabhängiger Test aus v1.33.0 entschärft, der je nach Tageszeit kippte.

## v1.34.2 — Logo gestapelt auf den Kartenseiten

- Auf der Anmeldung und allen übrigen Kartenseiten steht das Logo jetzt in seiner Originalform, also Blüte über der Wortmarke, mittig auf der Karte. Der Kopf der Anmeldung führt deshalb nur noch die Terminvereinbarung, sonst stünde die Marke zweimal da.
- Die Landingpages und die Kopfzeile der Anwendung behalten die quere Form mit dem Signet links, dort passt gestapelt nicht hin.
- Zentriert wird nur das Logo, nicht der Text. Auf Seiten wie Datenschutz stehen lange Absätze in derselben Karte, und zentrierter Fließtext liest sich schlecht.

## v1.34.1 — Das Original-Logo statt eines Nachbaus

- Der nachgezeichnete Blüten-Nachbau aus v1.34.0 ist raus. Verwendet wird jetzt die Originaldatei aus der Illustrator-Vorlage, unverändert.
- Drei Fassungen in `client/public`: das gestapelte Logo auf weißem Grund, dasselbe freigestellt (nur das äußere Weiß ist transparent, der weiße Kreis in der Blütenmitte bleibt erhalten) und das Signet allein für schmale Leisten.
- Auf dunklem Grund sitzt das Logo in einem hellen Feld, statt umgefärbt zu werden. Die Wortmarke ist anthrazit und wäre auf Navy nicht lesbar, und ein umgefärbtes Logo ist kein Logo mehr. phalanx.de löst es genauso.

## v1.34.0 — Marke: Logo, Phalanx-Look, Umschalter

- Das Logo ist jetzt echt vorhanden, als SVG statt als Textzeile: Signet mit den sechs Blütenblättern auf der geschliffenen Scheibe, daneben die Wortmarke in Kapitälchen. Scharf in jeder Größe, ohne zusätzlichen Netzaufruf, in einer hellen und einer dunklen Variante.
- Die Palette und die Schriftwahl kommen eins zu eins von phalanx.de und capitalmatch.de: `--pxl-navy`, `--pxl-gold`, `--pxl-papier` und die übrigen, Georgia für Überschriften, der goldene Kicker in Versalien. Die bisherigen Variablennamen zeigen jetzt auf diese Palette, deshalb bricht nichts.
- Alle Außenseiten laufen über den gemeinsamen Container und stehen damit auf der dunklen Phalanx-Bühne: Anmeldung, Mitmachen, Registrierung, Einladung, Partner, Kapitalpartner, Bewertung, Datenschutz und die öffentlichen Projektseiten.
- Die Arbeitsflächen bleiben bewusst hell. Tabellen und Formulare liest man dort stundenlang, und dafür taugt eine Marketing-Bühne nicht. Gemeinsam sind Logo, Farben und die Schrift der Überschriften.
- Markenumschalter unten links, auf jeder Seite: phalanx.de, christian-neusser.de, CapitalMatch und Expert Network, der aktuelle hervorgehoben.
- Terminvereinbarung ist überall erreichbar: im Kopf der Außenseiten, am Fuß der Landingpages und in der Kopfzeile der Anwendung.

## v1.33.0 — Verfügbarkeit: fragen, wenn es etwas zu fragen gibt

Aufgefallen an einer Akte mit fünf identischen Bestätigungen im Abstand von genau zwei Wochen. Der Experte hatte „verfügbar ab 1.10." gemeldet und konnte jedes Mal nur dasselbe antworten.

- Die Erinnerung richtet sich nicht mehr nach dem Kalender, sondern nach dem Aussagewert der Angabe. Wer ein Datum in der Zukunft nennt, wird eine Woche vor diesem Termin gefragt und nicht alle vierzehn Tage. Ist der Termin erreicht oder vorbei, wird gefragt, denn dann ist offen, ob die Person wirklich frei ist.
- „Sofort" und „teilweise" altern weiter in vierzehn Tagen, weil sie etwas über heute sagen. „Ausgebucht" ändert sich selten und altert in dreißig Tagen.
- Ein Deckel von neunzig Tagen sorgt dafür, dass auch ein Termin weit in der Zukunft nicht dazu führt, dass ein Profil einschläft.
- Der Frische-Score kennt dieselbe Regel. Wer aus gutem Grund nicht gefragt wird, gilt nicht plötzlich als „nicht bestätigt" und verschwindet damit aus „Verfügbar jetzt". Die alte Aufrufform bleibt unverändert gültig.
- In der Expertenakte werden aufeinanderfolgende identische Angaben zu einer Zeile zusammengefasst, mit allen Bestätigungsdaten daneben. Fünf gleiche Zeilen waren keine Historie, sondern Rauschen. Ein echter Wechsel bleibt eine eigene Zeile.
- Neue Datei `utils/verfuegbarkeit.js` als gemeinsame Regel für Job, Frische-Score, Suche und Matching. Test `v133.test.js`.

## v1.32.0 — Anbindung an Phalanx OS, Teil A

- **Anmeldung über Phalanx OS** für Admin- und Staff-Konten: Authorization Code Flow mit PKCE (S256), vollständige Prüfung des ID-Tokens gegen `jwks_uri` inklusive Aussteller, Empfänger, Ablauf und Einmalkennung. Ohne neue Abhängigkeit gebaut, weil `openid-client` v6 reines ESM ist und der Server CommonJS. Verknüpft wird über `sub`, nie über die E-Mail. Neue Konten entstehen über diesen Weg nicht, und die Rolle hier gilt, nicht die in Phalanx OS. Die Experten-Registrierung bleibt unverändert.
- **Datenpool-Abgleich** alle 30 Minuten (`PHALANX_SYNC_INTERVALL_MIN`, 0 schaltet ab), mit `updated_since`-Polling je konfiguriertem Tag. Die Dublettenprüfung ist dieselbe, die Listenimport und Selbstregistrierung schon nutzen, deshalb entstehen keine Duplikate zwischen den Wegen. Treffer werden ergänzt, nie überschrieben. Unbekannte kommen als `vorregistriert` mit Quelle `phalanx-pool` an, mehrdeutige Namen in die Warteliste „Zuordnung prüfen". Gelöscht wird nichts.
- **Rückmeldung** der Ankünfte per idempotentem Upsert mit `source_id`. Als Job statt als Haken an jeder Statuswechselstelle, damit keine vergessen wird. Fehler bleiben in der Warteschlange und blockieren nie einen Nutzerfluss.
- **Werbeeinwilligung nach § 7 UWG** zentral im Mail-Wrapper geprüft, nicht in einzelnen Jobs. Automatisierte Post an Adressen ohne Einwilligung wird abgewiesen und in der Outbox mit Status `gesperrt` protokolliert. Einzelkorrespondenz und transaktionale Mails gehen weiter durch. Der Listenimport setzt die Sperre ebenfalls, mit der Registrierung fällt sie.
- Kontakte aus dem Pool nimmt der Einladungszyklus vom automatischen Löschen aus, weil das CRM sie als führende Quelle weiterführt.
- Verwaltungsseite mit Verbindungsprüfung, Zahlen je Tag-Segment, Knopf „Jetzt synchronisieren" und Lauf-Protokoll. Kennzeichen „Phalanx-Netzwerk" in der Expertenliste.
- Der Scheduler kann jetzt auch Intervalljobs, bisher gab es nur den Tageslauf um 06:00.
- Migration 0034, Modul `server/sync/phalanxpool.js`, Test `v132.test.js` gegen Fixtures statt gegen das Netz. README-Abschnitt ergänzt.

## v1.31.0 — Kapitalpartner

Rückmeldung aus der Ansprache: Ein Kontakt sieht sich nicht als Interim Manager, möchte aber als Finanzierer ins Netzwerk. Für diese Rolle passte bisher nichts.

- Eigener Bereich „Kapitalpartner" mit eigener Tabelle. Keine Tagessätze, keine Verfügbarkeitsschleife, keine Profil-Erinnerung, keine automatischen Mails. Ein Leasinghaus ist immer verfügbar.
- Öffentliche Seite unter `/kapitalpartner` in Sie-Form, mit einer Erfassungsmaske, die zu Finanzierern passt: Finanzierungsarten, Objektarten, Branchen, Volumenbereich, Entscheidungsdauer.
- Das entscheidende Feld ist die Bonitätslage: normal, schwach, laufende Sanierung, StaRUG, Eigenverwaltung, Insolvenz. Fast jeder finanziert gute Bonität. Wertvoll für Sanierungsmandate sind die, die weitergehen, und genau danach lässt sich filtern.
- Verzeichnis im Admin mit Filtern nach Bonitätslage, Finanzierungsart, gesuchtem Betrag und Volltext über Objekte und Branchen. Die Volumensuche berücksichtigt offene Grenzen.
- Kennzahl „Finanzieren auch im Verfahren", weil das die Zahl ist, die im Ernstfall zählt.
- Knopf „Zu Kapitalpartner machen" in der Expertenakte. Der Kontakt wandert herüber, wird aus der Interim-Ansprache genommen und bekommt die Zielgruppe `kapitalpartner`. Das Expertenprofil bleibt bestehen, gelöscht wird nichts.
- Migration 0033, Route `/api/kapitalpartner`, öffentliche Route `/api/public/kapitalpartner-bewerbung`, Test `v131.test.js`.

## v1.30.0 — Tagessätze ändern, ohne zu suchen

Rückmeldung aus der Praxis vom ersten Experten im Self-Service: Tagessatz eintragen gewollt, „Bearbeiten" gesucht, nicht gefunden.

- Die Tagessatz-Übersicht zeigt jetzt getrennt, was aktuell gilt und was Historie ist. Vorher standen beide Gruppen ununterscheidbar in einer Tabelle.
- Neben jedem geltenden Satz ein Knopf „ändern". Er belegt das Formular mit den bisherigen Werten vor und springt dorthin. Ein Satz darüber erklärt, dass Sätze nie überschrieben, sondern fortgeschrieben werden und es deshalb kein Bearbeiten gibt.
- Frühere Sätze sind eingeklappt, die Übersicht bleibt ruhig.
- Wer noch keinen Satz hat, liest das jetzt im Klartext samt Grund, statt eine leere Tabelle zu sehen.
- Das Formular ist zweisprachig, bisher war es nur deutsch, obwohl die Seite umschaltbar ist.
- Die fehlenden Bausteine auf dem Experten-Dashboard sind anklickbar und führen direkt an die richtige Stelle. Dazu Sprungmarken für Kurzprofil, Skills, Dokumente, Ausbildung, Stationen und Tagessätze.

## v1.29.0 — Ansprache: Erfolge sichtbar, Nachfolger vorgeschlagen

- BUGFIX: Die Auswertung zählte nur die vorbereiteten Kontakte, die Arbeitsliste aber auch die eingeladenen. Wer aus der eingeladenen Gruppe ankam, tauchte nirgends als Erfolg auf. Der Trichter stand auf null, während auf dem Dashboard neue Profile erschienen. Die Herkunft aus der Ansprache steht jetzt in einem eigenen Feld und überlebt den Statuswechsel beim Ankommen. Migration 0032 trägt sie für alle bestehenden Kontakte nach.
- Neuer Reiter „Angeschrieben": alle, bei denen Du schon warst, neueste zuerst, mit Reaktion, Notiz und dem Vermerk, wer inzwischen angekommen ist. Das Datum lässt sich dort korrigieren.
- Neuer Reiter „Mögliche Nachfolger": Die Plattform durchsucht Position, Kurzprofil und Firmenname nach Hinweisen auf eine Nachfolgeabsicht und legt eine Vorschlagsliste vor. Neben jedem Namen steht das Wort, das den Vorschlag ausgelöst hat. Gesetzt wird nichts, die Zielgruppe entscheidest Du je Person.
- Auswertung zusätzlich nach Zielgruppe aufgeschlüsselt.
- In der Expertenakte steht jetzt, ob und wann die Person über LinkedIn angesprochen wurde, mit Reaktion, Wiedervorlage, Priorität, Herkunftsliste und der internen Notiz.
- Test `v129.test.js`.

## v1.28.0 — Dashboard zeigt, was zuletzt passiert ist

- Drei neue Listen auf dem Admin-Dashboard, je fünf Einträge, jeder anklickbar bis in die Expertenakte: neu dazugekommen, Verfügbarkeit aktualisiert, Profil angepasst.
- Bei „neu dazugekommen" zählt der Tag, an dem jemand wirklich dazugehört. Wer aus der Ansprache übernommen wurde, erscheint mit dem Datum der Zusammenführung statt mit dem Importdatum, und ist als „aus der Ansprache" gekennzeichnet.
- Bei „Profil angepasst" steht in jeder Zeile, was geändert wurde und ob die Person selbst gehandelt hat oder das Büro.
- Die Kennzahlen oben zählen nur noch Menschen mit eigenem Konto. Vorbereitete und eingeladene Kontakte stehen getrennt darunter, mit Weg zur Ansprache. Vorher liefen die 766 vorbereiteten Kontakte in „Einwilligung fehlt" und ließen den Pool voller aussehen, als er ist.
- Die Kennzahlen brauchten bisher über 2000 Datenbankabfragen je Aufruf, jetzt sind es fünf.
- BUGFIX: Ein Profil ließ sich nicht mehr löschen, sobald für die Person einmal ein Capitalmatch-Übergabelink erzeugt worden war. Das betraf die Art.-17-Löschung ebenso wie die 120-Tage-Frist für vorbereitete Kontakte. Der Fehler kam mit v1.27.0 und wäre erst in einigen Wochen aufgefallen.
- BUGFIX: Der Löschfrist-Job brach beim ersten Datensatz ab, der sich nicht löschen ließ, und alle folgenden Löschungen fielen still aus. Jetzt wird einzeln aufgeräumt, Fehlschläge werden protokolliert und im Ergebnis ausgewiesen.
- Test `v128.test.js`, dazu zwei Testdateien gegen Störungen aus der gemeinsamen Testdatenbank abgesichert.

## v1.27.1 — Capitalmatch-Domain bestätigt

- `CAPITALMATCH_URL` steht jetzt standardmäßig auf `https://www.capitalmatch.de`, die Adresse ist geprüft und gehört zur Phalanx GmbH. Die Variable überschreibt den Standard weiterhin.

## v1.27.0 — Übergabe an Capitalmatch

- Zielgruppe je Kontakt (Interim, CFO, Nachfolger) direkt in der Arbeitsliste.
- Für Nachfolger erzeugt ein Klick einen Übergabelink für Capitalmatch. In der URL steht ausschließlich eine Zufallskennung, Name, Firma und Position holt Capitalmatch server-zu-server mit gemeinsamem Schlüssel ab. Sieben Tage gültig, erneuter Aufruf liefert den schon verschickten Link zurück.
- Capitalmatch meldet die erfolgte Registrierung zurück, der Kontakt steht dann in der Ansprache auf Interesse.
- Ohne gesetzten `HANDOVER_KEY` ist die Maschinenstrecke geschlossen, nicht offen. Schlüsselvergleich in konstanter Zeit.
- Neuer Reiter „Capitalmatch" mit Stand je Übergabe: verschickt, geöffnet, registriert, abgelaufen.
- Migration 0031, Route `/api/handover` und `/api/ansprache/...`, Test `v127.test.js`. Gegenstelle in phalanx-v01 folgt.

## v1.26.1 — Kontakte aus der Ansprache nehmen

- Neben jedem Kontakt in der Arbeitsliste ein Symbol „aus der Ansprache nehmen", mit Grund. Die Person verschwindet aus allen Listen, der Datensatz bleibt.
- Eine schlanke Merkliste („Nicht ansprechen") überlebt das Löschen des Profils und filtert künftige Importe. Sie enthält nur, was zum Wiedererkennen nötig ist, und dient allein dazu, jemanden nicht zu kontaktieren.
- Jeder Ausschluss ist mit einem Klick zurücknehmbar, dann taucht der Datensatz wieder auf.
- Aktive Konten (registriert, freigegeben) lassen sich hier nicht herausnehmen, dafür gibt es die Ausschlussliste in der Expertenakte.
- Ausgeschlossene zählen im Trichter gesondert und verzerren die Quoten nicht mehr. Migration 0030.

## v1.26.0 — Ansprache-Cockpit

- Arbeitsliste für die persönliche Ansprache: „Heute dran" nach Priorität und Tagespensum, „Wiedervorlage" nach einstellbarer Frist, Reaktionen in einem Klick, interne Notiz, Sammelaktion für den Nachtrag.
- Trichter mit Antwort- und Registrierungsquote, aufgeschlüsselt nach Priorität, Kanal und Herkunftsliste. CSV-Export des gesamten Standes.
- Aus dem Cockpit geht keine Mail raus, mit Test abgesichert.
- Datenschutzerklärung um die Vorregistrierung ergänzt: Kategorien, berechtigtes Interesse nach Art. 6 Abs. 1 lit. f, Art.-14-Information bei der ersten Ansprache, Zusammenführung, 120-Tage-Löschung, Widerspruchsrecht. Speicherfristen für eingeladene Kontakte und Abrechnungsbelege ergänzt.
- Migration 0029, Route `/api/ansprache`, Test `v126.test.js`.

## v1.25.2 — Eingeladene laufen über den allgemeinen Link nicht mehr vor eine Wand

- Wer schon eingeladen wurde, aber nie ein Passwort vergeben hat, bekam bei der Registrierung über `/mitmachen` nur ein „E-Mail-Adresse bereits registriert". Jetzt geht die Einladung noch einmal raus, mit einem klaren Hinweis aufs Postfach. Wer die Einladung angenommen hat, bekommt weiterhin die eindeutige Abfuhr.

## v1.25.1 — Fehlerhafte Spaltenerkennung im Einladungs-Upload

- BUGFIX: Das Muster für den Nachnamen traf auch auf „vorname" zu, dadurch lasen Vor- und Nachname dieselbe Spalte. Betroffene standen als „Achim Achim" in der Liste. Die Muster sind jetzt verankert.
- Der Einladungs-Upload lehnt Dateien ab, die nach einer Vorregistrierungsliste aussehen (Spalten LinkedIn, Prio, Kanal, Quelle), bevor Einladungsmails rausgehen.
- Neu: „Import reparieren". Dieselbe Datei noch einmal hochladen, Namen werden richtiggestellt, Firma, Position und LinkedIn nachgetragen. Auf Wunsch wird der Einladungszyklus gestoppt. Es geht keine Mail raus.

## v1.25.0 — Vorregistrierung aus Kontaktlisten

- Neuer Status `vorregistriert`: vorbereitete Kontakte ohne Konto und ohne Einwilligung, für Menschen, die persönlich über LinkedIn angesprochen werden.
- Import als XLSX oder CSV über die Expertenliste oder über `server/scripts/vorregistrierung-import.js`. Dublettenprüfung über E-Mail, normalisierte LinkedIn-URL und Namensschlüssel, beliebig oft wiederholbar, Ergebnis als CSV.
- Zusammenführung bei der Selbstregistrierung über denselben Dreiklang. Genau ein Datensatz je Person. Mehrdeutige Namen kommen in die Warteliste „Zuordnung prüfen", statt geraten zu werden.
- Registrierungsformular fragt jetzt Vorname, Nachname und freiwillig das LinkedIn-Profil ab.
- Willkommensbanner im Dashboard und einmalige Mail `profil_ergaenzen` nach der Übernahme.
- Aufbewahrungsfrist von 120 Tagen (`VORREG_LOESCHFRIST_TAGE`) als Scheduler-Job, alle Regelmails schließen Vorregistrierte ausdrücklich aus.
- Einwilligungstext auf Version `2026-09-v2`, ergänzt um die Zusammenführung vorbereiteter Kontaktdaten.
- Migration 0028, neue Helfer `utils/normalisieren.js` und `utils/vorregistrierung.js`, Test `vorregistrierung.test.js`.

## v1.24.2 — Anmeldung für importierte Konten

- Anmeldung, Passwort-Reset und Registrierung vergleichen E-Mail-Adressen ohne Rücksicht auf Groß- und Kleinschreibung.
- Migration 0027 normalisiert vorhandene Adressen. Ein Passwort-Reset bestätigt zugleich die Adresse.
- Kontostatus und Knopf „Zugangslink senden" in der Expertenakte.

## v1.24.1 — Sicherheitsupdate der Abhängigkeiten

- multer 2.2.0, node-cron 4.6.0, xlsx 0.20.3 vom SheetJS-CDN, Overrides für brace-expansion und image-size.

## v1.24.0 — Dokumentenpflege und Quartalscheck

- Dokumente löschbar, verwaiste Einträge sichtbar und aufräumbar, Quartalscheck „Profil noch aktuell?".

## v1.23.0 — Abrechnung I

- Mandate, Leistungsnachweise, Gutschriften und Rechnungen als PDF, Kennzahlen und Buchhaltungs-Export.

Ältere Stände: siehe Git-Tags ab `v0.5.0`.
