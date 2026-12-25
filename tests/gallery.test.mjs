import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { assertPhotoContract, assertRecommendedContract, inspectWebp, verifyGallery, RECOMMENDED_MANIFEST } from '../scripts/verify-gallery.mjs';

const root = fileURLToPath(new URL('../public', import.meta.url));
async function current() {
  return {
    gallery: JSON.parse(await fs.readFile(path.join(root, 'gallery/manifest.json'), 'utf8')),
    catalog: JSON.parse(await fs.readFile(path.join(root, 'catalog.json'), 'utf8')),
  };
}

test('published gallery derivatives and replacement Standard samples retain their exact provenance', async () => {
  const result = await verifyGallery(root);
  assert.deepEqual(result, { photos: 108, standardSamples: 25, films: 5, recommendedPhotos: 270, recommendedCombinations: 14, verifiedImages: 807 });
});

test('recommended gallery contains the selected 270 original WebPs and resolves the exact captured combination, including FC', async () => {
  const { catalog } = await current();
  const manifest = JSON.parse(await fs.readFile(path.join(root, RECOMMENDED_MANIFEST), 'utf8'));
  assertRecommendedContract(manifest, catalog);
  // Digest of the authorized source folder's sorted basename + original bytes' hashes.
  const sourceIndex = manifest.items.map(item => item.sourceFilename + ' ' + item.sourceSha256 + '\n').sort().join('');
  assert.equal(createHash('sha256').update(sourceIndex).digest('hex'), 'd5f2d5e5cd01c5f9ad58c81d3ef3180a5d9cca2c005b96278ba2cc718f05d714');
  const castPhoto = manifest.items.find(item => item.combinationId.endsWith('__filmcast'));
  assert(castPhoto);
  assert(manifest.items.some(item => !item.combinationId.endsWith('__filmcast')), 'The neutral capture must stay neutral');
  for (const change of [
    photo => { photo.combinationId = photo.combinationId.replace(/__filmcast$/, ''); },
    photo => { photo.exif.LUT1Name = 'another.cube'; },
    photo => { photo.exif.GPSLongitude = 123; },
    photo => { photo.authoringPath = '/private/original.webp'; },
    photo => { photo.exif.LUT2Opacity = 50; },
    photo => { photo.thumbnailPath = photo.path; },
    photo => { photo.path = '/gallery/recommended/../private.webp'; },
    photo => { photo.sourceFilename = 'private/' + photo.sourceFilename; },
  ]) {
    const photo = structuredClone(castPhoto);
    change(photo);
    assert.throws(() => assertRecommendedContract({ ...manifest, items: [photo], counts: { photos: 1, films: 1, combinations: 1 } }, catalog));
  }
});

test('gallery keeps the captured film and user-confirmed recommended paper, including paperless Velvia', async () => {
  const { gallery, catalog } = await current();
  assertPhotoContract(gallery, catalog);
  const velvia = gallery.items.find(item => item.filmId === 'fujifilm_velvia_100');
  assert(velvia && velvia.paperId === null && velvia.combinationId === 'fujifilm_velvia_100__direct_scan');
  for (const mutate of [
    item => { item.filmId = 'kodak_portra_400'; },
    item => { item.paperId = 'kodak_portra_endura'; },
    item => { item.combinationId = 'fujifilm_c200__digital_scan'; },
    item => { item.exif.LUT1Name = 'Unknown.cube'; },
    item => { item.exif.LUT1Opacity = 50; },
    item => { item.exif.LUT2Opacity = 100; },
    item => { item.previewLut = 'std'; },
    item => { item.exif.GPSLatitude = 37; },
    item => { item.path = '/gallery/../original.jpg'; },
  ]) {
    const changed = structuredClone(gallery);
    mutate(changed.items.find(item => item.filmId === 'fujifilm_c200'));
    assert.throws(() => assertPhotoContract(changed, catalog));
  }
});

test('a LUT-on photograph cannot enter the Standard preview inputs', async () => {
  const { gallery, catalog } = await current();
  for (const mutate of [
    sample => { sample.cameraMetadata.LUT1Opacity = 100; },
    sample => { sample.cameraMetadata.LUT2Opacity = 100; },
    sample => { sample.cameraMetadata.PhotoStyle = 'V-Log'; },
    sample => { sample.cameraId = 'S5II'; },
    sample => { sample.sourceFilename = gallery.items[0].sourceFilename; },
    sample => { sample.inputKind = 'review-jpeg'; },
  ]) {
    const changed = structuredClone(catalog);
    mutate(changed.samples.find(sample => sample.inputKind === 'camera-std'));
    assert.throws(() => assertPhotoContract(gallery, changed));
  }
});

test('freely licensed Standard samples keep their licence, source page and camera', async () => {
  const { gallery, catalog } = await current();
  // The site now shows only the maker's own photographs; the rules stay for any licensed photo added later.
  assert.equal(catalog.samples.filter(sample => sample.id.startsWith('free_')).length, 0);
  const own = catalog.samples.find(sample => sample.inputKind === 'camera-std');
  const free = { ...structuredClone(own), id: 'free_koi_leaves', source: 'https://commons.wikimedia.org/wiki/File:Koi.jpg', sourceFilename: 'Koi.jpg', sourceKind: 'camera-jpeg',
    license: 'CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/), by Someone', credit: 'Someone · CC BY-SA 4.0', creditEn: 'Someone · CC BY-SA 4.0', cameraId: 'S5II' };
  free.cameraMetadata.Model = 'DC-S5M2'; free.cameraMetadata.Software = 'Ver.1.0';
  const withFree = { ...catalog, samples: [free, ...catalog.samples] };
  assert.doesNotThrow(() => assertPhotoContract(gallery, withFree));
  for (const mutate of [
    sample => { sample.source = null; },
    sample => { sample.source = 'http://commons.wikimedia.org/wiki/File:x.jpg'; },
    sample => { sample.source = 'https://example.com/photo.jpg'; },
    sample => { sample.license = 'All rights reserved'; },
    sample => { sample.cameraId = 'S1II'; },
    sample => { sample.cameraMetadata.Software = 'Adobe Lightroom'; },
    sample => { sample.cameraMetadata.PhotoStyle = 'Natural'; },
    sample => { sample.cameraMetadata.LUT1Opacity = 100; },
    sample => { sample.sourceKind = 'edited'; },
  ]) {
    const changed = structuredClone(withFree);
    mutate(changed.samples.find(sample => sample.id === 'free_koi_leaves'));
    assert.throws(() => assertPhotoContract(gallery, changed));
  }
});

test('derivative inspection rejects EXIF/XMP metadata and corrupted containers', async () => {
  const { gallery } = await current(), item = gallery.items[0];
  const bytes = await fs.readFile(path.join(root, item.path));
  assert.deepEqual(inspectWebp(bytes), { width: item.width, height: item.height });
  for (const type of ['EXIF', 'XMP ']) {
    const chunk = Buffer.alloc(10); chunk.write(type); chunk.writeUInt32LE(2, 4); chunk.write('xx', 8);
    const withMetadata = Buffer.concat([bytes, chunk]);
    withMetadata.writeUInt32LE(withMetadata.length - 8, 4);
    assert.throws(() => inspectWebp(withMetadata), /private EXIF\/XMP/);
  }
  assert.throws(() => inspectWebp(bytes.subarray(0, bytes.length - 1)), /Truncated/);
});
