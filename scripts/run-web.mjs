// Use a supported Node runtime even when this Mac's default shell has Node 14.
// Other environments use their installed Node 22.12+ or 24+ normally.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { delimiter, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const supported = version => { const [major,minor]=version.replace(/^v/,'').split('.').map(Number); return major>22 || major===22&&minor>=12; };
let runtime = process.execPath;
if (!supported(process.version)) {
  const bundled = resolve(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node');
  if (existsSync(bundled)) {
    const check=spawnSync(bundled,['--version'],{encoding:'utf8'});
    if (check.status===0 && supported(check.stdout.trim())) runtime=bundled;
  }
  if (runtime===process.execPath) { console.error('Node.js 22.12 이상을 설치한 뒤 다시 실행해 주세요.'); process.exit(1); }
}
const action=process.argv[2] || 'dev';
function run(args) { const result=spawnSync(runtime,args,{cwd:root,stdio:'inherit'}); if(result.error)throw result.error; if(result.status!==0)process.exit(result.status || 1); }
function build() { run(['node_modules/typescript/bin/tsc','-b']); run(['node_modules/vite/bin/vite.js','build']); run(['scripts/pack-static.mjs']); }
function buildCloudflare() { build(); run(['scripts/prepare-cloudflare.mjs']); run(['scripts/package-source.mjs']); run(['scripts/verify-cloudflare.mjs']); }
if (action==='build') { build(); }
else if (action==='build:cloudflare') { buildCloudflare(); }
else if (action==='deploy:cloudflare') { run(['scripts/check-app-release.mjs']); buildCloudflare(); run(['node_modules/wrangler/bin/wrangler.js','deploy','--config','wrangler.jsonc',...process.argv.slice(3)]); }
else if (action==='preview:upload') {
  // Uploads a version without promoting it: production keeps serving the current deployment,
  // and this build is reachable only at https://<alias>-sosang.<account>.workers.dev.
  // The alias is random and kept in .preview-alias (gitignored) so the URL stays the same.
  const aliasFile = new URL('../.preview-alias', import.meta.url);
  let alias = existsSync(aliasFile) ? readFileSync(aliasFile, 'utf8').trim() : '';
  if (!/^[a-z][a-z0-9-]{5,40}$/.test(alias)) { alias = 't' + randomBytes(6).toString('hex'); writeFileSync(aliasFile, alias + '\n'); }
  buildCloudflare();
  run(['node_modules/wrangler/bin/wrangler.js','versions','upload','--config','wrangler.jsonc','--preview-alias',alias,'--message','private preview',...process.argv.slice(3)]);
}
else if (action==='preview:fast') { run(['scripts/preview-fast.mjs',...process.argv.slice(3)]); }
else if (action==='preview:cloudflare') { run(['node_modules/wrangler/bin/wrangler.js','dev','--config','wrangler.jsonc','--ip','127.0.0.1',...process.argv.slice(3)]); }
else if (action==='cloudflare:login') { run(['node_modules/wrangler/bin/wrangler.js','login',...process.argv.slice(3)]); }
else if (action==='verify:assets') { run(['--experimental-strip-types','scripts/verify-assets.mjs',...process.argv.slice(3)]); }
else if (action==='test') { run(['--experimental-strip-types','--test','tests/lut.test.ts','tests/bitmap-file.test.ts','tests/catalog-split.test.ts','tests/film-families.test.ts','tests/look-library.test.ts','tests/look-selection.test.ts','tests/look-link.test.ts','tests/lut-names.test.ts','tests/print-timing.test.ts','tests/download-zip.test.ts','tests/camera-std.test.ts','tests/cloudflare.test.mjs','tests/geo.test.mjs','tests/contact.test.mjs','tests/usage.test.mjs','tests/downloads.test.mjs','tests/legacy-redirect.test.mjs','tests/i18n.test.ts','tests/pack-static.test.mjs','tests/gallery.test.mjs','tests/supplied-fuji.test.mjs','tests/platform.test.ts','tests/app-commands.test.mjs','tests/app-update.test.mjs','tests/github-release.test.mjs','tests/intro-pages.test.mjs','tests/first-host.test.mjs','tests/courier.test.ts','tests/courier-adjust.test.ts','tests/raw-develop.test.ts','tests/raw-output.test.ts','tests/raw-store.test.ts','tests/raw-looks.test.ts','tests/import-days.test.ts','tests/raw-menu.test.ts','tests/raw-effects.test.ts','tests/film-effects.test.ts','tests/raw-color.test.ts','tests/photo-decode.test.ts','tests/fuji-recipe.test.ts','tests/easy-mode.test.ts','tests/lut-strength.test.ts']); }
else if (action==='build:app') { run(['node_modules/typescript/bin/tsc','-b']); run(['node_modules/vite/bin/vite.js','build','--config','vite.app.config.ts']); }
else if (action==='dev:app') { run(['node_modules/vite/bin/vite.js','--config','vite.app.config.ts']); }
else if (action==='app:dev' || action==='app:build') { process.env.PATH=`${resolve(homedir(),'.cargo','bin')}${delimiter}${process.env.PATH}`; if (process.platform==='win32') run(['scripts/fetch-onnxruntime-windows.mjs']); run(['node_modules/@tauri-apps/cli/tauri.js',action==='app:dev'?'dev':'build',...process.argv.slice(3)]); }
else if (action==='release:app') { run(['scripts/release-app.mjs',...process.argv.slice(3)]); }
else if (action==='dev' || action==='preview') { run(['node_modules/vite/bin/vite.js',...(action==='preview'?['preview']:[]),'--host','127.0.0.1',...process.argv.slice(3)]); }
else { console.error('Unknown command:',action); process.exit(1); }
