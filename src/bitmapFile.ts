/**
 * Opaque pixels as an uncompressed 24-bit BMP. Every browser shows it like a PNG with the same
 * colours, without the ~0.1 s of packing and unpacking a PNG of a preview takes.
 * Returns null for a picture with transparency, which this format cannot hold.
 * The 40-byte header is deliberate: WebKit refuses the longer one that names a colour space.
 */
export function bitmapFile(pixels: Uint8ClampedArray, width: number, height: number): Blob | null {
  if (!(width > 0) || !(height > 0) || pixels.length !== width * height * 4) return null
  const row = (width * 3 + 3) & ~3, head = 54
  const file = new Uint8Array(head + row * height), view = new DataView(file.buffer)
  file[0] = 0x42; file[1] = 0x4d // "BM"
  view.setUint32(2, file.length, true); view.setUint32(10, head, true)
  view.setUint32(14, 40, true); view.setInt32(18, width, true); view.setInt32(22, height, true)
  view.setUint16(26, 1, true); view.setUint16(28, 24, true); view.setUint32(34, row * height, true)
  let i = 0, alpha = 255
  for (let y = height - 1; y >= 0; y--) { // Rows run bottom to top, channels B G R.
    let p = head + y * row
    for (let x = 0; x < width; x++, i += 4, p += 3) {
      file[p] = pixels[i + 2]; file[p + 1] = pixels[i + 1]; file[p + 2] = pixels[i]; alpha &= pixels[i + 3]
    }
  }
  return alpha === 255 ? new Blob([file], { type: 'image/bmp' }) : null
}
