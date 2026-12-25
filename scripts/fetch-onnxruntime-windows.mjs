// Puts the Windows app's AI noise reduction engine into vendor/onnxruntime-windows/, from where
// src-tauri/tauri.windows.conf.json bundles it beside the program. Runs before every Windows
// build, on Windows and on macOS (release-app.mjs); does nothing when the files are there.
//
// The files are Microsoft's own signed builds, from nuget.org and from a repackaging on PyPI.
// Only these files are read out of the packages, and each must have the SHA-256 below. DirectML.dll
// is not among them: Windows 10 1903 and later has it, and 1.8.0 was tried and works.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FOLDER = path.join(root, 'vendor/onnxruntime-windows');
const ORT = 'https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime.directml/1.24.4/microsoft.ml.onnxruntime.directml.1.24.4.nupkg';
const CRT = 'https://files.pythonhosted.org/packages/0e/1e/8a9d623ee1e25c9ad2070e2a03ee643ff46a16df0eabbc299323cb7fef82/msvc_runtime-14.51.36231-cp315-cp315-win_amd64.whl';
export const FILES = [
  {
    name: 'onnxruntime.dll',
    url: ORT,
    entry: 'runtimes/win-x64/native/onnxruntime.dll',
    sha256: 'e7eedec6a6f26dc39dc948276a75ef6d2bee3fff944d874ceed0bbd3b97bff40',
  },
  {
    name: 'onnxruntime-ThirdPartyNotices.txt',
    url: ORT,
    entry: 'ThirdPartyNotices.txt',
    sha256: 'fb0af774b4d7cffc5b9d046f2aaeade2f37df2f80abf8033c95dfffcc77a8866',
  },
  // The engine needs the Visual C++ runtime, which not every PC has.
  ...[
    ['msvcp140.dll', '7c26614e1d733892c2deac7e245ce115504b1d80592dd0a01b08e3e5a55f89ca'],
    ['msvcp140_1.dll', '206c931bf90fdad8816de3b5e2ef80b2bcaa9406c89ecc05fe6fddffe251e982'],
    ['vcruntime140.dll', 'd1f4225df2cd877dbf130d5668a021dce3f94118455ff5ec952061c30afc9ce7'],
    ['vcruntime140_1.dll', 'a7146c08f89fe5b04541ab507cdb59ff7b44534d4ba3c668a426c6450a03434e'],
  ].map(([name, sha256]) => ({ name, url: CRT, entry: `msvc_runtime-14.51.36231.data/data/Scripts/${name}`, sha256 })),
];

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

async function range(url, from, to) {
  const response = await fetch(url, { headers: { Range: `bytes=${from}-${to}` } });
  assert.equal(response.status, 206, `${url} does not serve parts of the file (${response.status})`);
  return Buffer.from(await response.arrayBuffer());
}

/** One file out of a zip on a server, without the rest of the zip. */
export async function zipEntry(url, wanted) {
  const head = await fetch(url, { method: 'HEAD' });
  assert(head.ok, `Could not reach ${url} (${head.status})`);
  const size = Number(head.headers.get('content-length'));
  const tail = await range(url, Math.max(0, size - 65_557), size - 1);
  const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  assert(end >= 0, `${url} is not a zip`);
  const at = tail.readUInt32LE(end + 16);
  const list = await range(url, at, at + tail.readUInt32LE(end + 12) - 1);
  for (let p = 0; p + 46 <= list.length;) {
    const length = list.readUInt16LE(p + 28);
    if (list.toString('utf8', p + 46, p + 46 + length) === wanted) {
      const method = list.readUInt16LE(p + 10), packed = list.readUInt32LE(p + 20), start = list.readUInt32LE(p + 42);
      const local = await range(url, start, start + 29);
      const from = start + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
      const data = await range(url, from, from + packed - 1);
      assert(method === 0 || method === 8, `Unknown compression of ${wanted}`);
      return method ? inflateRawSync(data) : data;
    }
    p += 46 + length + list.readUInt16LE(p + 30) + list.readUInt16LE(p + 32);
  }
  assert.fail(`${wanted} is not in ${url}`);
}

export async function fetchWindowsEngine() {
  await fs.mkdir(FOLDER, { recursive: true });
  for (const file of FILES) {
    const target = path.join(FOLDER, file.name);
    const there = await fs.readFile(target).catch(() => null);
    if (there && sha256(there) === file.sha256) continue;
    const bytes = await zipEntry(file.url, file.entry);
    assert.equal(sha256(bytes), file.sha256, `${file.name} is not the expected file`);
    await fs.writeFile(target + '.part', bytes);
    await fs.rename(target + '.part', target);
    console.log(`Fetched ${file.name} (${(bytes.length / 1e6).toFixed(1)} MB)`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await fetchWindowsEngine();
