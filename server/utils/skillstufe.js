/**
 * v1.58.0 — Eine Skala, die Anker hat.
 *
 * `expert_skills.level` war Freitext. "gut", "sehr gut", "Experte",
 * "langjährig" — jeder schreibt etwas anderes, und zwei Profile lassen
 * sich nicht vergleichen. Für eine Suche nach "Experte in Maschinenbau"
 * ist das wertlos.
 *
 * Drei Stufen mit nachprüfbaren Ankern, nach dem Vorbild von Klaiton. Die
 * Anker sind der ganze Trick: Ohne sie ist jeder überall Experte. Mit
 * ihnen muss man sich an etwas messen, das man selbst nachrechnen kann.
 *
 * Das Besondere hier: Wir können gegenrechnen. Seit v1.57.0 stehen die
 * Projektreferenzen mit Branche und Zeitraum in der Datenbank, und daraus
 * ergibt sich, wie viele Jahre und wie viele Projekte jemand in einer
 * Branche wirklich hat. Das wird nicht gegen den Experten verwendet — es
 * wird ihm gezeigt, bevor er einstuft.
 */
const STUFEN = {
  1: {
    name: 'Grundkenntnis',
    anker: 'bis 3 Jahre Erfahrung oder höchstens 2 Projekte',
    jahre_bis: 3,
    projekte_bis: 2,
  },
  2: {
    name: 'Fortgeschritten',
    anker: '3 bis 5 Jahre Erfahrung oder 3 bis 5 Projekte',
    jahre_bis: 5,
    projekte_bis: 5,
  },
  3: {
    name: 'Experte',
    anker: 'mehr als 5 Jahre Erfahrung oder mehr als 5 Projekte',
    jahre_bis: null,
    projekte_bis: null,
  },
};

const GUELTIGE_STUFEN = [1, 2, 3];

/**
 * Welche Stufe die Referenzen hergeben.
 *
 * Großzügig gerechnet: Es reicht, wenn eines der beiden Maße passt, so
 * wie der Anker es sagt ("oder", nicht "und"). Wer vier kurze Projekte in
 * einer Branche hatte, ist fortgeschritten, auch wenn die Jahre nicht
 * zusammenkommen.
 */
function stufeAusReferenzen(referenzen, begriff) {
  const suche = String(begriff || '').toLowerCase().trim();
  if (!suche) return null;

  const passend = referenzen.filter((r) => {
    const text = `${r.branche || ''} ${r.titel || ''} ${r.rolle || ''}`.toLowerCase();
    return text.includes(suche);
  });
  if (!passend.length) return null;

  let monate = 0;
  for (const r of passend) {
    if (!r.von) continue;
    const von = new Date(r.von);
    const bis = r.bis ? new Date(r.bis) : new Date();
    monate += Math.max(0, (bis.getFullYear() - von.getFullYear()) * 12
      + (bis.getMonth() - von.getMonth()));
  }
  const jahre = Math.round((monate / 12) * 10) / 10;
  const projekte = passend.length;

  // Die höhere der beiden Einstufungen gewinnt, weil der Anker "oder" sagt.
  let stufe = 1;
  if (jahre > 5 || projekte > 5) stufe = 3;
  else if (jahre >= 3 || projekte >= 3) stufe = 2;

  return { stufe, jahre, projekte, referenzen: passend.length };
}

/**
 * Was die Oberfläche beim Einstufen anzeigt.
 *
 * Kein Urteil, ein Hinweis. "Deine Referenzen sprechen für Stufe 2" hilft
 * beim Einschätzen; "Stufe 3 ist unzulässig" wäre anmaßend — vielleicht
 * hat jemand zwanzig Jahre Erfahrung, die er nie als Referenz erfasst hat.
 */
function hinweis(referenzen, begriff, gewaehlt) {
  const aus = stufeAusReferenzen(referenzen, begriff);
  if (!aus) return null;

  const basis = `${aus.referenzen} ${aus.referenzen === 1 ? 'Referenz' : 'Referenzen'}`
    + `, zusammen ${aus.jahre} ${aus.jahre === 1 ? 'Jahr' : 'Jahre'}`;

  if (!gewaehlt || gewaehlt === aus.stufe) {
    return { art: 'info', text: `${basis} — das entspricht Stufe ${aus.stufe} (${STUFEN[aus.stufe].name}).` };
  }
  if (gewaehlt > aus.stufe) {
    return {
      art: 'nachfrage',
      text: `${basis}. Das spricht für Stufe ${aus.stufe}. `
        + 'Wenn du mehr Erfahrung hast, als hier steht, trag sie als Referenz nach.',
    };
  }
  return {
    art: 'info',
    text: `${basis} — das würde für Stufe ${aus.stufe} reichen. Du hast dich niedriger eingestuft.`,
  };
}

/** Freitext aus `level` auf eine Stufe abbilden, wo es eindeutig ist. */
function ausAltemLevel(level) {
  const l = String(level || '').toLowerCase().trim();
  if (!l) return null;
  if (/experte|expert|sehr\s*gut|hervorragend|langjährig|langjaehrig/.test(l)) return 3;
  if (/fortgeschritten|gut\b|erfahren|solide/.test(l)) return 2;
  if (/grund|basis|anfänger|anfaenger|wenig|gering/.test(l)) return 1;
  return null; // nicht raten
}

module.exports = { STUFEN, GUELTIGE_STUFEN, stufeAusReferenzen, hinweis, ausAltemLevel };
