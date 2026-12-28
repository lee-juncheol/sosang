import { fujistyleFields, fujistyleRecipeUrl } from './recipe-import.mjs';

// Cloudflare supplies this country code; no IP address or location is stored.
// Missing geolocation lets the browser apply its own language fallback.
export function localeForCountry(country) {
  if (typeof country !== 'string' || !/^[A-Z]{2}$/.test(country) || country === 'XX') return null;
  return country === 'KR' ? 'ko' : 'en';
}

// Origins of the sosang desktop app's WebView (macOS/Linux, then Windows). Static files allow
// any origin through _headers; this list is for responses the Worker builds itself.
// Only functions and the default handler may be exported: workerd treats every named export
// as an entrypoint and refuses to start on a constant.
const APP_ORIGINS = ['tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost'];

export function isAppOrigin(origin) {
  return APP_ORIGINS.includes(origin);
}

// Update information for the desktop app's updater. The release step publishes the file as a
// static asset; until there is one, 204 tells the updater there is no update. Apps up to 1.0.8
// read the first path, which stays at 1.0.9; later apps read the second, so a version that needs
// a newer macOS never reaches an app that cannot say so.
const APP_UPDATE_PATHS = ['/app/latest.json', '/app/v2/latest.json'];

const READ_ONLY = 'GET, HEAD';

function methodNotAllowed(headers) {
  return new Response(JSON.stringify({ error: 'method_not_allowed' }), {
    status: 405,
    headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8', Allow: READ_ONLY },
  });
}

function locale(request) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    Vary: 'Origin',
  };
  const origin = request.headers.get('Origin');
  if (origin && isAppOrigin(origin)) headers['Access-Control-Allow-Origin'] = origin;
  if (request.method !== 'GET' && request.method !== 'HEAD') return methodNotAllowed(headers);
  // Do not trust query parameters or caller-supplied country/language headers.
  const body = JSON.stringify({ locale: localeForCountry(request.cf?.country) });
  return new Response(request.method === 'HEAD' ? null : body, { headers });
}

async function appUpdate(request, env, path) {
  const headers = { 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' };
  if (request.method !== 'GET' && request.method !== 'HEAD') return methodNotAllowed(headers);
  // Ask the asset store for the file itself; query strings and caller headers are not passed on.
  const asset = await env.ASSETS.fetch(new Request(new URL(path, request.url), { method: request.method }));
  if (asset.status === 404) return new Response(null, { status: 204, headers });
  if (!asset.ok) return new Response(null, { status: 502, headers });
  return new Response(request.method === 'HEAD' ? null : asset.body, {
    headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8', ...(asset.headers.get('ETag') ? { ETag: asset.headers.get('ETag') } : {}) },
  });
}

// Messages from the in-app and on-site contact form. Each one is kept in the CONTACT KV store for
// CONTACT_TTL_DAYS and, when CONTACT_WEBHOOK (a Discord webhook URL secret) is set, also posted
// there. The caller's IP address is used only as the rate-limit key and is not stored.
// wrangler.jsonc: CONTACT has no namespace id, so wrangler creates it on the first deploy;
// CONTACT_LIMIT allows 3 messages a minute from one address.
const CONTACT_PATH = '/api/contact';
const CONTACT_TTL_DAYS = 180;
const CONTACT_MAX_BODY = 16 * 1024;
const CONTACT_LIMITS = { message: 4000, email: 200, field: 80 };
const CONTEXT_FIELDS = ['source', 'version', 'os', 'camera', 'firmware', 'locale'];

function json(body, status, headers) {
  return new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' } });
}

function cleanText(value, max, { multiline = false } = {}) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') return null;
  const text = value.normalize('NFC').replace(multiline ? /[\u0000-\u0009\u000B-\u001F\u007F]/g : /[\u0000-\u001F\u007F]/g, '').trim();
  return text.length > max ? null : text;
}

/** The fields kept from a contact request, or null when it is not acceptable. */
export function contactMessage(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const message = cleanText(input.message, CONTACT_LIMITS.message, { multiline: true });
  if (!message || message.length < 5) return null;
  const email = cleanText(input.email, CONTACT_LIMITS.email);
  if (email === null || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return null;
  const context = {};
  const given = input.context && typeof input.context === 'object' && !Array.isArray(input.context) ? input.context : {};
  for (const field of CONTEXT_FIELDS) {
    const value = cleanText(given[field], CONTACT_LIMITS.field);
    if (value === null) return null;
    if (value) context[field] = value;
  }
  return { message, ...(email ? { email } : {}), context };
}

function webhookText(entry) {
  const facts = Object.entries(entry.context).map(([key, value]) => `${key}: ${value}`).join(' · ');
  const text = [`sosang 문의 ${entry.received}`, facts, entry.email ? `reply: ${entry.email}` : 'reply: (none)', '', entry.message].join('\n');
  return text.length > 1900 ? `${text.slice(0, 1900)}…` : text;
}

async function contact(request, env, ctx) {
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Origin' };
  const origin = request.headers.get('Origin');
  const sameSite = origin === new URL(request.url).origin;
  if (origin && isAppOrigin(origin)) headers['Access-Control-Allow-Origin'] = origin;
  if (request.method === 'OPTIONS' && headers['Access-Control-Allow-Origin']) {
    return new Response(null, { status: 204, headers: { ...headers, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' } });
  }
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { ...headers, Allow: 'POST' });
  // Only this site and the desktop app may send; other pages cannot post on a visitor's behalf.
  if (!sameSite && !isAppOrigin(origin)) return json({ error: 'forbidden' }, 403, headers);
  if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) return json({ error: 'bad_request' }, 415, headers);
  if (!env.CONTACT) return json({ error: 'unavailable' }, 503, headers);
  if (env.CONTACT_LIMIT) {
    const key = request.headers.get('CF-Connecting-IP') || 'unknown';
    const { success } = await env.CONTACT_LIMIT.limit({ key });
    if (!success) return json({ error: 'rate_limited' }, 429, headers);
  }
  const raw = await request.text();
  if (raw.length > CONTACT_MAX_BODY) return json({ error: 'bad_request' }, 413, headers);
  let input;
  try { input = JSON.parse(raw); } catch { return json({ error: 'bad_request' }, 400, headers); }
  // Hidden field that people never see; forms that fill it in are bots. Answer as if it worked.
  if (input && typeof input === 'object' && input.website) return json({ ok: true }, 200, headers);
  const fields = contactMessage(input);
  if (!fields) return json({ error: 'bad_request' }, 400, headers);
  const received = new Date().toISOString();
  const entry = { received, ...fields };
  const id = `${received}-${crypto.randomUUID().slice(0, 8)}`;
  await env.CONTACT.put(`msg:${id}`, JSON.stringify(entry), { expirationTtl: CONTACT_TTL_DAYS * 86400 });
  if (env.CONTACT_WEBHOOK) {
    const post = fetch(env.CONTACT_WEBHOOK, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: webhookText(entry), allowed_mentions: { parse: [] } }),
    }).catch(() => {});
    if (ctx?.waitUntil) ctx.waitUntil(post); else await post;
  }
  return json({ ok: true }, 200, headers);
}

// Anonymous camera usage from the desktop app: which body and firmware it reached and whether
// reads and writes worked. Rows hold no serial, device id, IP address, file name or photo; the
// app sends each distinct row at most once a day. Stored in the USAGE D1 database (created on
// the first deploy, like CONTACT); USAGE_LIMIT allows 30 rows a minute from one address.
const USAGE_PATH = '/api/usage';
const USAGE_EVENTS = ['status', 'list', 'register', 'delete', 'rearrange', 'restore', 'card_list', 'card_register'];
const USAGE_SUPPORT = ['supported', 'experimental', 'unsupported'];
const USAGE_TEXT = /^[\w .()/+-]{1,40}$/;
// For a camera that was not found: what the app saw instead (no device, other devices only, or
// a LUMIX in PC(Storage) mode). Only these categories, never a device name.
const USAGE_SEEN = ['nothing', 'other', 'storage'];
// For settings data the app could not read: which check failed (lumix-lut `Reason`). Only these
// fixed words, never camera data.
const USAGE_REASONS = ['short', 'not_settings', 'length', 'no_luts', 'luts_ambiguous', 'record_length', 'no_titles', 'titles_ambiguous', 'count', 'read_only'];
// With such a failure, numbers describing where the data keeps its LUT records and title table
// (lumix-lut `layout_shape`: counts, item numbers, lengths, small header words). Only digits, a
// few letters and separators; never names, LUT values or the serial.
const USAGE_SHAPE = /^[0-9a-fhilnpx._-]{1,200}$/;
// For a camera operation that failed: which steps failed and the code each one gave, such as
// verify-2019 (same pattern as STEP in src/platform.ts). Never a name or the serial.
const USAGE_STEP = /^(read|write|verify|restore)-[0-9a-z]{1,16}(\.(read|write|verify|restore)-[0-9a-z]{1,16}){0,5}$/;

/** The row kept from a usage report, or null when it is not acceptable. */
export function usageRow(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const { event, model = '', firmware = '', support = '', result, ms, version, os = '', seen = '', reason = '', shape = '', step = '' } = input;
  if (!USAGE_EVENTS.includes(event)) return null;
  if (typeof result !== 'string' || !/^[a-z_]{1,40}$/.test(result)) return null;
  if (!Number.isInteger(ms) || ms < 0 || ms > 3_600_000) return null;
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) return null;
  for (const text of [model, firmware, os]) if (typeof text !== 'string' || (text && !USAGE_TEXT.test(text))) return null;
  if (support && !USAGE_SUPPORT.includes(support)) return null;
  if (seen && !USAGE_SEEN.includes(seen)) return null;
  if (reason && !USAGE_REASONS.includes(reason)) return null;
  if (shape && (typeof shape !== 'string' || result !== 'unknown_layout' || !USAGE_SHAPE.test(shape))) return null;
  if (step && (typeof step !== 'string' || result === 'ok' || !USAGE_STEP.test(step))) return null;
  return { event, model, firmware, support, result, ms, version, os, seen, reason, shape, step };
}

let usageTableReady = false;
async function usage(request, env) {
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Origin' };
  const origin = request.headers.get('Origin');
  if (isAppOrigin(origin)) headers['Access-Control-Allow-Origin'] = origin;
  if (request.method === 'OPTIONS' && isAppOrigin(origin)) {
    return new Response(null, { status: 204, headers: { ...headers, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' } });
  }
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { ...headers, Allow: 'POST' });
  if (!isAppOrigin(origin)) return json({ error: 'forbidden' }, 403, headers);
  if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) return json({ error: 'bad_request' }, 415, headers);
  if (!env.USAGE) return json({ error: 'unavailable' }, 503, headers);
  if (env.USAGE_LIMIT) {
    const { success } = await env.USAGE_LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' });
    if (!success) return json({ error: 'rate_limited' }, 429, headers);
  }
  const raw = await request.text();
  if (raw.length > 2048) return json({ error: 'bad_request' }, 413, headers);
  let row;
  try { row = usageRow(JSON.parse(raw)); } catch { row = null; }
  if (!row) return json({ error: 'bad_request' }, 400, headers);
  if (!usageTableReady) {
    await env.USAGE.prepare('CREATE TABLE IF NOT EXISTS usage (id INTEGER PRIMARY KEY, received TEXT NOT NULL, event TEXT NOT NULL, model TEXT, firmware TEXT, support TEXT, result TEXT NOT NULL, ms INTEGER, version TEXT, os TEXT, seen TEXT, reason TEXT, shape TEXT, step TEXT)').run();
    // Tables made before `seen` existed get the column here; it fails once it is there.
    try { await env.USAGE.prepare('ALTER TABLE usage ADD COLUMN seen TEXT').run(); } catch { /* already added */ }
    try { await env.USAGE.prepare('ALTER TABLE usage ADD COLUMN reason TEXT').run(); } catch { /* already added */ }
    try { await env.USAGE.prepare('ALTER TABLE usage ADD COLUMN shape TEXT').run(); } catch { /* already added */ }
    try { await env.USAGE.prepare('ALTER TABLE usage ADD COLUMN step TEXT').run(); } catch { /* already added */ }
    usageTableReady = true;
  }
  await env.USAGE.prepare('INSERT INTO usage (received, event, model, firmware, support, result, ms, version, os, seen, reason, shape, step) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(new Date().toISOString(), row.event, row.model, row.firmware, row.support, row.result, row.ms, row.version, row.os, row.seen, row.reason, row.shape, row.step).run();
  return json({ ok: true }, 200, headers);
}

// LUT downloads from the website and the app: the saved file's name (which film look, print and
// format), whether the server's file or a browser-made one was saved, and where. One row per
// saved file; no IP address or anything else about the person. Same USAGE database and
// USAGE_LIMIT as camera usage.
const DOWNLOAD_PATH = '/api/download';
const DOWNLOAD_KINDS = ['file', 'made'];
const DOWNLOAD_SOURCES = ['web', 'app'];

/** The row kept from a download report, or null when it is not acceptable. */
export function downloadRow(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const { lut, kind, source } = input;
  if (typeof lut !== 'string' || !/^[A-Za-z0-9-]{1,80}\.(cube|zip)$/.test(lut)) return null;
  if (!DOWNLOAD_KINDS.includes(kind) || !DOWNLOAD_SOURCES.includes(source)) return null;
  return { lut, format: lut.endsWith('.zip') ? 'zip' : /VLOG\.cube$/.test(lut) ? 'vlog' : 'std', kind, source };
}

let downloadTableReady = false;
async function download(request, env) {
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Origin' };
  const origin = request.headers.get('Origin');
  const allowed = isAppOrigin(origin) || origin === new URL(request.url).origin;
  if (isAppOrigin(origin)) headers['Access-Control-Allow-Origin'] = origin;
  if (request.method === 'OPTIONS' && isAppOrigin(origin)) {
    return new Response(null, { status: 204, headers: { ...headers, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' } });
  }
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { ...headers, Allow: 'POST' });
  if (!allowed) return json({ error: 'forbidden' }, 403, headers);
  if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) return json({ error: 'bad_request' }, 415, headers);
  if (!env.USAGE) return json({ error: 'unavailable' }, 503, headers);
  if (env.USAGE_LIMIT) {
    const { success } = await env.USAGE_LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' });
    if (!success) return json({ error: 'rate_limited' }, 429, headers);
  }
  const raw = await request.text();
  if (raw.length > 1024) return json({ error: 'bad_request' }, 413, headers);
  let row;
  try { row = downloadRow(JSON.parse(raw)); } catch { row = null; }
  if (!row) return json({ error: 'bad_request' }, 400, headers);
  if (!downloadTableReady) {
    await env.USAGE.prepare('CREATE TABLE IF NOT EXISTS downloads (id INTEGER PRIMARY KEY, received TEXT NOT NULL, lut TEXT NOT NULL, format TEXT NOT NULL, kind TEXT NOT NULL, source TEXT NOT NULL)').run();
    downloadTableReady = true;
  }
  await env.USAGE.prepare('INSERT INTO downloads (received, lut, format, kind, source) VALUES (?, ?, ?, ?, ?)')
    .bind(new Date().toISOString(), row.lut, row.format, row.kind, row.source).run();
  return json({ ok: true }, 200, headers);
}

// One pasted FUJISTYLE recipe link -> its settings (see recipe-import.mjs). Same-origin or the
// desktop app only, USAGE_LIMIT per address, cached a day per recipe page.
const RECIPE_IMPORT_PATH = '/api/recipe-import';
async function recipeImport(request, env, ctx) {
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Origin' };
  const origin = request.headers.get('Origin');
  const url = new URL(request.url);
  if (isAppOrigin(origin)) headers['Access-Control-Allow-Origin'] = origin;
  if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405, { ...headers, Allow: 'GET' });
  if (origin && !isAppOrigin(origin) && origin !== url.origin) return json({ error: 'forbidden' }, 403, headers);
  const page = fujistyleRecipeUrl(url.searchParams.get('url'));
  if (!page) return json({ error: 'unsupported_url' }, 400, headers);
  if (env.USAGE_LIMIT) {
    const { success } = await env.USAGE_LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' });
    if (!success) return json({ error: 'rate_limited' }, 429, headers);
  }
  const cacheKey = new Request('https://recipe-import.cache/' + encodeURIComponent(page));
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const hit = cache && await cache.match(cacheKey);
  if (hit) return json(await hit.json(), 200, headers);
  let response;
  try { response = await fetch(page, { redirect: 'manual', headers: { Accept: 'text/html', 'User-Agent': 'sosang-recipe-import/1.0' } }); }
  catch { return json({ error: 'upstream' }, 502, headers); }
  if (response.status === 404) return json({ error: 'not_found' }, 404, headers);
  if (!response.ok || !(response.headers.get('Content-Type') || '').includes('text/html')) return json({ error: 'upstream' }, 502, headers);
  const html = await response.text();
  if (html.length > 2_000_000) return json({ error: 'upstream' }, 502, headers);
  const result = { ...fujistyleFields(html), url: page, source: 'FUJISTYLE' };
  if (!result.fields.length) return json({ error: 'no_settings' }, 422, headers);
  if (cache) ctx?.waitUntil?.(cache.put(cacheKey, new Response(JSON.stringify(result), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=86400' } })));
  return json(result, 200, headers);
}

// Preview versions (`npm run preview:upload`) are served at <alias>-sosang.<account>.workers.dev
// and share production bindings, so they never write statistics or send inquiries and ask
// search engines not to index them.
export function isPreviewHost(hostname) {
  return hostname.endsWith('.workers.dev') && !hostname.startsWith('sosang.');
}

async function previewFetch(request, env, ctx, pathname) {
  if (pathname === CONTACT_PATH || pathname === USAGE_PATH || pathname === DOWNLOAD_PATH) {
    if (request.method === 'POST') return json({ ok: true, preview: true }, 200, { 'Cache-Control': 'no-store' });
  }
  return productionFetch(request, env, ctx, pathname);
}

function productionFetch(request, env, ctx, pathname) {
  if (pathname === '/api/locale') return locale(request);
  if (pathname === CONTACT_PATH) return contact(request, env, ctx);
  if (pathname === USAGE_PATH) return usage(request, env);
  if (pathname === DOWNLOAD_PATH) return download(request, env);
  if (APP_UPDATE_PATHS.includes(pathname)) return appUpdate(request, env, pathname);
  if (pathname === RECIPE_IMPORT_PATH) return recipeImport(request, env, ctx);
  if (pathname.startsWith(HASHED_ASSETS)) return hashedAsset(request, env);
  return env.ASSETS.fetch(request);
}

// _headers lets browsers keep /assets/* for a year, and that rule also covers its 404s. A file
// asked for in the moments before a new version has spread must not stay missing for a year.
const HASHED_ASSETS = '/assets/';
async function hashedAsset(request, env) {
  const response = await env.ASSETS.fetch(request);
  if (response.status !== 404) return response;
  const missing = new Response(response.body, response);
  missing.headers.set('Cache-Control', 'no-store');
  return missing;
}

// The first address of the site. Search engines listed it instead of sosang.app, so its pages move
// there for good. Only pages: installed desktop apps read updates, LUTs and pictures from this host.
const FIRST_HOST = 'sosang.film-lab-jc.workers.dev';
const PAGES = /^\/(?:index\.html|(?:ko|en)(?:\/.*)?)?$/;
function movedPage(request, { hostname, pathname, search }) {
  if (hostname !== FIRST_HOST || !PAGES.test(pathname) || !['GET', 'HEAD'].includes(request.method)) return null;
  const target = pathname === '/index.html' ? '/' : pathname;
  return new Response(null, { status: 301, headers: { Location: `https://sosang.app${target}${search}`, 'Cache-Control': 'public, max-age=3600' } });
}

// GitHub once turned "**https://sosang.app/**입니다" in the README into a link to /**입니다, and
// search engines still ask for it. No real path starts with two asterisks.
const BROKEN_LINK = /^\/(?:\*|%2A){2}/i;
function brokenLink(request, { pathname }) {
  if (!BROKEN_LINK.test(pathname) || !['GET', 'HEAD'].includes(request.method)) return null;
  return new Response(null, { status: 301, headers: { Location: 'https://sosang.app/', 'Cache-Control': 'public, max-age=3600' } });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const moved = movedPage(request, url) || brokenLink(request, url);
    if (moved) return moved;
    const { pathname, hostname } = url;
    if (!isPreviewHost(hostname)) return productionFetch(request, env, ctx, pathname);
    const response = await previewFetch(request, env, ctx, pathname);
    const marked = new Response(response.body, response);
    marked.headers.set('X-Robots-Tag', 'noindex, nofollow');
    return marked;
  },
};
