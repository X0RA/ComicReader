export interface Tile { x: number; y: number; width: number; height: number; left: number; top: number; inputWidth: number; inputHeight: number }
export interface AxisSeam { start: number; end: number; prevEnd: number }
export function upscaleTiles(width: number, height: number, tileSize = 256, overlap = 16, multiple = 1): Tile[] {
  const tiles: Tile[] = [];
  for (let y = 0; y < height; y += tileSize) for (let x = 0; x < width; x += tileSize) {
    const w = Math.min(tileSize, width - x), h = Math.min(tileSize, height - y);
    const left = Math.max(0, x - overlap), top = Math.max(0, y - overlap);
    tiles.push({ x, y, width: w, height: h, left, top,
      inputWidth: Math.ceil((Math.min(width, x + w + overlap) - left) / multiple) * multiple,
      inputHeight: Math.ceil((Math.min(height, y + h + overlap) - top) / multiple) * multiple });
  }
  return tiles;
}
/** Extended output span and leading seam end (in input pixels) for seamless overlap feathering. */
export function tileAxisSpan(pos: number, length: number, total: number, tileSize = 256, blend = 8): AxisSeam {
  const prevBefore = pos > 0 ? Math.min(blend, Math.floor(tileSize / 2)) : 0;
  const prevAfter = pos > 0 ? Math.min(blend, pos + length < total ? Math.floor(length / 2) : length) : 0;
  const nextLen = Math.min(tileSize, total - (pos + length));
  const nextAfter = nextLen > 0 ? Math.min(blend, pos + length + nextLen < total ? Math.floor(nextLen / 2) : nextLen) : 0;
  return { start: pos - prevBefore, end: pos + length + nextAfter, prevEnd: pos + prevAfter };
}
export function writeTileIntoRow(
  row: Uint8ClampedArray, rowWidth: number, rowTop: number,
  values: Float32Array, tile: Tile, scale: number,
  xSpan: AxisSeam, ySpan: AxisSeam,
) {
  const outW = tile.inputWidth * scale, outH = tile.inputHeight * scale, plane = outW * outH;
  const x0 = xSpan.start * scale, x1 = xSpan.end * scale, prevX1 = xSpan.prevEnd * scale;
  const y0 = ySpan.start * scale, y1 = ySpan.end * scale;
  const blendW = tile.x > 0 ? prevX1 - x0 : 0;
  for (let py = y0; py < y1; py++) {
    const srcY = py - tile.top * scale, dstY = py - rowTop;
    for (let px = x0; px < x1; px++) {
      const src = srcY * outW + (px - tile.left * scale), dst = (dstY * rowWidth + px) * 4;
      const t = blendW > 0 && px < prevX1 ? (px - x0 + 0.5) / blendW : 1;
      for (let c = 0; c < 3; c++) {
        const value = Math.max(0, Math.min(1, values[c * plane + src])) * 255;
        row[dst + c] = Math.round(t < 1 ? row[dst + c] * (1 - t) + value * t : value);
      }
      row[dst + 3] = 255;
    }
  }
}
export function blendVerticalSeam(row: Uint8ClampedArray, previous: Uint8ClampedArray, width: number, seamHeight: number) {
  for (let y = 0; y < seamHeight; y++) {
    const t = (y + 0.5) / seamHeight, inv = 1 - t, offset = y * width * 4;
    for (let x = 0; x < width * 4; x += 4) {
      const i = offset + x;
      row[i] = Math.round(previous[i] * inv + row[i] * t);
      row[i + 1] = Math.round(previous[i + 1] * inv + row[i + 1] * t);
      row[i + 2] = Math.round(previous[i + 2] * inv + row[i + 2] * t);
      row[i + 3] = 255;
    }
  }
}
export function reflectPixel(value: number, size: number): number {
  if (size <= 1) return 0;
  const period = 2 * (size - 1), n = ((value % period) + period) % period;
  return n < size ? n : period - n;
}
