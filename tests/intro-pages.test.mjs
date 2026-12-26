import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { SITE, TOPICS, homeData, introFacts, introFiles, pagePath } from '../scripts/intro-pages.mjs';

const read = name => fs.readFile(new URL(`../${name}`, import.meta.url), 'utf8');
const catalog = JSON.parse(await read('public/catalog.json'));
const facts = introFacts(catalog);
const pages = TOPICS.flatMap(topic => ['ko', 'en'].map(locale => ({ topic, locale, path: pagePath(locale, topic) })));

test('committed introduction pages match the catalog (npm run intro:pages rewrites them)', async () => {
  for (const [name, text] of Object.entries(introFiles(catalog))) assert.equal(await read(`public/${name}`), text, `public/${name} is out of date`);
  assert((await read('index.html')).includes(homeData(facts)), 'index.html structured data is out of date');
});

test('the introductions state the catalog counts and cameras without JavaScript', async () => {
  assert.equal(facts.combinations, catalog.counts.ready + facts.digitalCount);
  assert.equal(facts.inCamera.length + facts.postOnly.length, catalog.cameraAdapters.models.length);
  for (const name of ['ko/index.html', 'en/index.html', 'llms.txt']) {
    const text = await read(`public/${name}`), body = text.slice(Math.max(0, text.indexOf('<body>')));
    for (const fact of [facts.films, facts.digitalCount, facts.looks, ...facts.inCamera, ...facts.postOnly]) assert(body.includes(String(fact)), `${name} misses ${fact}`);
  }
});

test('every page has its own title, address, language pair, answers and existing links', async () => {
  const seen = new Set();
  for (const { topic, locale, path } of pages) {
    const html = await read(`public${path}index.html`);
    assert(!/undefined|NaN|\[object/.test(html), path);
    assert(html.includes(`<html lang="${locale}">`) && html.includes(`<link rel="canonical" href="${SITE}${path}">`));
    for (const other of ['ko', 'en']) assert(html.includes(`hreflang="${other}" href="${SITE}${pagePath(other, topic)}"`));
    const title = html.match(/<title>(.*?)<\/title>/)[1];
    assert(/LUMIX/.test(title) && !seen.has(title), title);
    seen.add(title);
    const data = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
    assert.equal(data['@graph'][0]['@type'], 'SoftwareApplication');
    assert(!/aggregateRating|"review"/.test(html), 'there are no ratings to state');
    assert.equal(data['@graph'][1].mainEntity.length, html.match(/<section /g).length);
    for (const [, src] of html.matchAll(/ src="\/([^"]+)"/g)) await fs.access(new URL(`../public/${src}`, import.meta.url));
    const nav = html.match(/<header>.*?<nav[^>]*>(.*?)<\/nav>/)[1];
    for (const other of TOPICS) assert(nav.includes(`href="${pagePath(locale, other)}"${other === topic ? ' aria-current="page"' : ''}>`), `${path} menu misses ${other}`);
    for (const [, href] of html.matchAll(/ href="(\/(?:ko|en)\/[^"]*)"/g)) assert(pages.some(page => page.path === href), href);
  }
});

test('the studio page, sitemap, robots.txt and llms.txt point to the pages that exist', async () => {
  const html = await read('index.html');
  assert(html.includes(`<link rel="canonical" href="${SITE}/"/>`));
  const noscript = html.match(/<noscript>(.*)<\/noscript>/)[1], map = await read('public/sitemap.xml'), llms = await read('public/llms.txt');
  const listed = [...map.matchAll(/<loc>(.*?)<\/loc>/g)].map(match => match[1]);
  assert.deepEqual(listed.sort(), [`${SITE}/`, ...pages.map(page => SITE + page.path)].sort());
  for (const { path } of pages) assert(noscript.includes(`href="${path}"`) && llms.includes(`(${SITE}${path})`), path);
  assert((await read('public/robots.txt')).includes(`Sitemap: ${SITE}/sitemap.xml`));
  await fs.access(new URL('../public/og.jpg', import.meta.url));
});
