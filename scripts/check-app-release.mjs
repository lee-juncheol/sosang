// Stop a site deploy that would replace the published desktop app release with an older one.
// app-release/ is not in git, so each checkout can hold a different (or no) release.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_SERVER, APP_UPDATE_SOURCE, APP_UPDATE_TARGET, APP_UPDATE_V2_SOURCE, APP_UPDATE_V2_TARGET, assertKeepsPublishedRelease } from './app-update.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const [source, target] of [[APP_UPDATE_SOURCE, APP_UPDATE_TARGET], [APP_UPDATE_V2_SOURCE, APP_UPDATE_V2_TARGET]]) {
  const response = await fetch(`${APP_SERVER}/${target}`, { cache: 'no-store' });
  if (response.status === 200) {
    const text = await fs.readFile(path.join(root, source), 'utf8').catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    assertKeepsPublishedRelease(text && JSON.parse(text), await response.json());
  } else if (response.status !== 204 && response.status !== 404) {
    throw new Error(`Could not read the published app release (${response.status})`);
  }
}
