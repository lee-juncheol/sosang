// Quick private preview: rebuild only the app bundle and sample photos into the existing
// dist-cloudflare, then upload a version at the private alias. LUTs are not copied or
// re-verified, so run `npm run preview:upload` (full build and checks) when LUTs or the
// catalog change, and always before a real deploy.
import fs from 'node:fs/promises';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'dist-cloudflare'), app = path.join(root, '.preview-app');
if (!existsSync(path.join(output, 'catalog.json'))) {
  console.error('dist-cloudflare가 없습니다. 먼저 npm run preview:upload 로 전체 빌드를 한 번 올려 주세요.');
  process.exit(1);
}

const aliasFile = path.join(root, '.preview-alias');
let alias = existsSync(aliasFile) ? readFileSync(aliasFile, 'utf8').trim() : '';
if (!/^[a-z][a-z0-9-]{5,40}$/.test(alias)) { alias = 't' + randomBytes(6).toString('hex'); writeFileSync(aliasFile, alias + '\n'); }

const tsc = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', '-b'], { cwd: root, stdio: 'inherit' });
if (tsc.status !== 0) process.exit(tsc.status || 1);
await build({ root, logLevel: 'warn', build: { outDir: app, emptyOutDir: true, copyPublicDir: false } });

// App bundle: replace hashed assets and the HTML entry points.
await fs.rm(path.join(output, 'assets'), { recursive: true, force: true });
await fs.cp(path.join(app, 'assets'), path.join(output, 'assets'), { recursive: true });
for (const name of await fs.readdir(app)) if (name.endsWith('.html')) await fs.copyFile(path.join(app, name), path.join(output, name));
// Sample photos and their manifest (review samples under samples/external stay private).
await fs.cp(path.join(root, 'public/samples'), path.join(output, 'samples'), {
  recursive: true, filter: entry => !path.relative(path.join(root, 'public/samples'), entry).split(path.sep).join('/').startsWith('external'),
});
// Small LUTs behind the studio's photo cards.
await fs.cp(path.join(root, 'public/look-thumbs'), path.join(output, 'look-thumbs'), { recursive: true });
// What's-new videos shown in the first-visit layer.
await fs.cp(path.join(root, 'public/whats-new'), path.join(output, 'whats-new'), { recursive: true });
// The site reads the split index; catalog.json is the fallback. Only the sample list changes.
const samples = JSON.parse(await fs.readFile(path.join(root, 'public/catalog.json'), 'utf8')).samples;
for (const file of ['catalog.json', 'catalog/index.json']) {
  const published = JSON.parse(await fs.readFile(path.join(output, file), 'utf8'));
  published.samples = samples;
  await fs.writeFile(path.join(output, file), JSON.stringify(published) + (file === 'catalog.json' ? '\n' : ''));
}
await fs.rm(app, { recursive: true, force: true });

const upload = spawnSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'versions', 'upload', '--config', 'wrangler.jsonc',
  '--preview-alias', alias, '--message', 'private preview (fast)', ...process.argv.slice(2)], { cwd: root, stdio: 'inherit' });
process.exit(upload.status ?? 1);
