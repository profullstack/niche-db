/**
 * The Goldilocks badge: a title's score as an SVG another site can show with
 * one <img>, and the snippet that site pastes.
 *
 * The image is 20px tall, the height README and footer badges share, so it
 * sits in a row with them. It carries no script, no font file and no link of
 * its own, which is what lets it through an image proxy and a strict CSP.
 */

/** Verdana at 11px, near enough: the text is pinned to this width with textLength. */
const WIDE = { m: 10.7, w: 9, '%': 11.8, G: 8.5 };
const NARROW = new Set(['i', 'l', 'j', '.', ' ', '·', ':']);
export const textWidth = (text) =>
  Math.ceil([...text].reduce((w, ch) => w + (WIDE[ch] ?? (NARROW.has(ch) ? 3.9 : 6.8)), 0));

const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

const PAD = 6;
const COLOURS = {
  label: ['#2b2f36', '#fff'],
  score: ['#f0a83c', '#1b1d21'],
  detail: ['#4a4f58', '#fff'],
  none: ['#8a8f98', '#fff'],
};

/** Segments laid left to right, each as wide as its text and no wider. */
function draw(segments, label) {
  let x = 0;
  const parts = segments.map(([text, colour, bold]) => {
    const [fill, ink] = COLOURS[colour];
    const inner = textWidth(text) + (bold ? 4 : 0);
    const width = inner + PAD * 2;
    const part =
      `<rect x="${x}" width="${width}" height="20" fill="${fill}"/>` +
      `<text x="${x + PAD}" y="14" fill="${ink}" textLength="${inner}" lengthAdjust="spacingAndGlyphs"${bold ? ' font-weight="bold"' : ''}>${esc(text)}</text>`;
    x += width;
    return part;
  });
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${x}" height="20" viewBox="0 0 ${x} 20" role="img" aria-label="${esc(label)}">` +
    `<title>${esc(label)}</title>` +
    `<clipPath id="r"><rect width="${x}" height="20" rx="3"/></clipPath>` +
    `<g clip-path="url(#r)" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">${parts.join('')}</g>` +
    '</svg>'
  );
}

/** What the badge says, for people who cannot see it. */
export const badgeLabel = (score) =>
  `Goldilocks Score ${score.goldilocks}%: critics ${score.critic.score}%, audience ${score.audience.score}%`;

/**
 * `style` is 'full' (the score and both halves) or 'score' (the score alone).
 * A null score draws a grey badge that says so, so a page never shows a broken image.
 */
export function badgeSvg(score, { style = 'full' } = {}) {
  if (!score)
    return draw(
      [
        ['Goldilocks', 'label'],
        ['no score', 'none'],
      ],
      'Goldilocks Score: no score for this title',
    );
  const segments = [
    ['Goldilocks', 'label'],
    [`${score.goldilocks}%`, 'score', true],
  ];
  if (style !== 'score')
    segments.push([`critics ${score.critic.score}% · audience ${score.audience.score}%`, 'detail']);
  return draw(segments, badgeLabel(score));
}

export const badgePath = (id, style) =>
  `/goldilocks/badge/${id}.svg${style === 'score' ? '?style=score' : ''}`;

/**
 * The badge as our own pages show it: the same image under an address that
 * changes when the numbers do, so a browser that kept the old picture asks
 * again. Avengers: Doomsday went from 52.5 to 59.5 and its own page went on
 * showing the 52.5 badge out of the browser's cache (2026-12-29). The address
 * to paste elsewhere stays the plain one: a pasted address cannot change.
 */
export const badgeSrc = (score) =>
  `${badgePath(score.id)}?v=${score.goldilocks}-${score.critic.score}-${score.audience.score}`;

/** Where a pasted badge links: by the title's id, so it survives the item row being replaced. */
export const scorePath = (id) => `/goldilocks/${id}`;

/**
 * The snippet to paste, as HTML and as Markdown. The alt text names the title
 * and not the numbers: the numbers change and a pasted alt does not.
 */
export function badgeSnippet(score, { site, style } = {}) {
  const src = `${site}${badgePath(score.id, style)}`;
  const href = `${site}${scorePath(score.id)}`;
  const alt = `Goldilocks Score: ${score.title}`;
  return {
    src,
    href,
    html: `<a href="${esc(href)}"><img src="${esc(src)}" alt="${esc(alt)}" height="20"></a>`,
    markdown: `[![${alt.replace(/[[\]\\]/g, '\\$&')}](${src})](${href})`,
  };
}
