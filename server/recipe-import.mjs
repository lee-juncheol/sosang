// Reads the settings of one FUJISTYLE recipe page for the recipe editor. Only the page the
// person pasted is fetched, only on fujistyleapp.com recipe paths, and only the setting
// labels/values plus the recipe name, author and URL (for credit) are returned. Photos and
// descriptions are not read or kept.

// Localised pages (/ko/, /de/, /zh/, /vi/, /th/ …) show the same recipe; the English page is read so labels match.
const RECIPE_URL = /^https:\/\/(?:www\.)?fujistyleapp\.com\/(?:[a-z]{2}(?:-[a-z]{2,4})?\/)?fujifilm-recipes\/([a-z0-9-]{1,160}-[0-9a-f]{8})\/?(?:[?#].*)?$/i;
export const FUJISTYLE_LABELS = ['Film Simulation', 'Dynamic Range', 'White Balance', 'Color Temperature', 'WB Shift Red', 'WB Shift Blue',
  'Grain Effect', 'Grain Size', 'Color Chrome Effect', 'Color Chrome FX Blue', 'Color', 'Sharpness', 'Highlight', 'Shadow',
  'Noise Reduction', 'Clarity', 'Exp. Compensation', 'ISO', 'Tone Curve'];

/** Canonical page URL for a pasted FUJISTYLE recipe link, or null. */
export function fujistyleRecipeUrl(input) {
  if (typeof input !== 'string' || input.length > 400) return null;
  const match = RECIPE_URL.exec(input.trim());
  return match ? `https://www.fujistyleapp.com/fujifilm-recipes/${match[1].toLowerCase()}/` : null;
}

const decode = text => text.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/\s+/g, ' ').trim();
const clean = (text, max) => typeof text === 'string' ? decode(text).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max) : '';

/** Setting fields, name and author from a recipe page's HTML. */
export function fujistyleFields(html) {
  const fields = [];
  const seen = new Set();
  for (const match of html.matchAll(/>([A-Z][A-Za-z. ]{1,30})<\/p><p class="[^"]*">([^<]{1,60})<\/p>/g)) {
    const label = decode(match[1]);
    if (!FUJISTYLE_LABELS.includes(label) || seen.has(label)) continue;
    seen.add(label);
    fields.push({ label, value: clean(match[2], 40) });
  }
  let name = '', author = '';
  for (const block of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    try {
      const data = JSON.parse(block[1]);
      if (data && data['@type'] === 'CreativeWork') { name = clean(data.name, 80); author = clean(data.contributor?.name, 60); break; }
    } catch { /* ignore malformed blocks */ }
  }
  return { name, author, fields };
}
