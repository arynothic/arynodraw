const PNG = [137, 80, 78, 71, 13, 10, 26, 10];
const SOF = new Set([0xc0, 0xc1, 0xc2]);

function allowedDimensions(width: number, height: number) {
  return width > 0 && height > 0 && width <= 8192 && height <= 8192 && width * height <= 32000000;
}

function validPng(data: Uint8Array, view: DataView) {
  let offset = 8;
  let hasPixels = false;
  while (offset + 12 <= data.length) {
    const length = view.getUint32(offset);
    const end = offset + 8 + length;
    if (end + 4 > data.length) return false;
    const type = String.fromCharCode(...data.subarray(offset + 4, offset + 8));
    if (Bun.hash.crc32(data.subarray(offset + 4, end)) !== view.getUint32(end)) return false;
    if (offset === 8 && (type !== 'IHDR' || length !== 13 || !allowedDimensions(view.getUint32(16), view.getUint32(20)))) return false;
    if (offset > 8 && type === 'IHDR') return false;
    if (type === 'IDAT' && length) hasPixels = true;
    if (type === 'IEND') return length === 0 && end + 4 === data.length && hasPixels;
    offset = end + 4;
  }
  return false;
}

function validJpeg(data: Uint8Array, view: DataView) {
  let offset = 2;
  let hasFrame = false;
  while (offset + 4 < data.length && data[offset] === 255) {
    while (data[offset + 1] === 255) offset++;
    const marker = data[offset + 1];
    if (offset + 4 > data.length) return false;
    const length = view.getUint16(offset + 2);
    if (length < 2 || offset + 2 + length > data.length) return false;
    if (SOF.has(marker) && length >= 8) {
      hasFrame = allowedDimensions(view.getUint16(offset + 7), view.getUint16(offset + 5));
      if (!hasFrame) return false;
    }
    if (marker === 0xda) return hasFrame && offset + 2 + length < data.length - 2;
    if (marker === 0xd9) return false;
    offset += 2 + length;
  }
  return false;
}

export function imageMime(data: Uint8Array): 'image/png' | 'image/jpeg' | null {
  if (data.length < 12) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (PNG.every((byte, index) => byte === data[index]) && validPng(data, view)) return 'image/png';
  if (data[0] === 255 && data[1] === 216 && data.at(-2) === 255 && data.at(-1) === 217 && validJpeg(data, view)) return 'image/jpeg';
  return null;
}
