const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function signedDistRoundedRect(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  const ox = Math.max(dx, 0);
  const oy = Math.max(dy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(dx, dy), 0) - r;
}

function clampByte(v) {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function blendPixel(buf, idx, r, g, b, alpha) {
  const a = Math.max(0, Math.min(1, alpha));
  if (a <= 0) return;
  const oldA = buf[idx + 3] / 255;
  const outA = a + oldA * (1 - a);
  if (outA <= 0) return;
  buf[idx] = clampByte((r * a + buf[idx] * oldA * (1 - a)) / outA);
  buf[idx + 1] = clampByte((g * a + buf[idx + 1] * oldA * (1 - a)) / outA);
  buf[idx + 2] = clampByte((b * a + buf[idx + 2] * oldA * (1 - a)) / outA);
  buf[idx + 3] = clampByte(outA * 255);
}

function renderIconPng(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const s = size / 256.0;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const px = x / s;
      const py = y / s;

      // Rounded dark app tile background (#141821 -> #0C0E14)
      const bgDist = signedDistRoundedRect(px, py, 128, 128, 118, 118, 56);
      if (bgDist < 1.0) {
        const aa = Math.max(0, Math.min(1, 0.8 - bgDist));
        const grad = py / 256;
        blendPixel(rgba, idx, 26 - grad * 12, 30 - grad * 14, 42 - grad * 18, aa);
      }

      // Subtle warm amber rim glow behind robot
      const haloD = Math.hypot(px - 128, py - 134);
      if (haloD < 95) {
        const hA = Math.pow(1 - haloD / 95, 2) * 0.24;
        blendPixel(rgba, idx, 255, 155, 50, hA);
      }

      // Antenna stem + glowing amber tip
      const antStem = signedDistRoundedRect(px, py, 128, 44, 5, 12, 4);
      if (antStem < 1.0) {
        blendPixel(rgba, idx, 167, 173, 181, Math.max(0, Math.min(1, 0.8 - antStem)));
      }
      const tipD = Math.hypot(px - 128, py - 30);
      if (tipD < 11) {
        blendPixel(rgba, idx, 255, 155, 50, Math.max(0, Math.min(1, (11 - tipD) / 2)));
      }

      // Silver ear pods (#A7ADB5)
      for (const ex of [38, 218]) {
        const ed = Math.hypot(px - ex, py - 138);
        if (ed < 22) {
          blendPixel(rgba, idx, 167, 173, 181, Math.max(0, Math.min(1, 22 - ed)));
        }
        if (ed < 13) {
          blendPixel(rgba, idx, 118, 124, 136, Math.max(0, Math.min(1, 13 - ed)));
        }
        if (ed < 6.5) {
          blendPixel(rgba, idx, 255, 155, 50, Math.max(0, Math.min(1, 6.5 - ed)));
        }
      }

      // Pearl-white ceramic head (#F3F4F6)
      const headD = signedDistRoundedRect(px, py, 128, 140, 88, 74, 48);
      if (headD < 1.2) {
        const aa = Math.max(0, Math.min(1, 0.9 - headD));
        const shade = Math.max(0, Math.min(1, (py - 66) / 148));
        blendPixel(rgba, idx, 252 - shade * 24, 253 - shade * 22, 255 - shade * 18, aa);
      }

      // Glossy black visor (#17191E)
      const visorD = signedDistRoundedRect(px, py, 128, 142, 71, 56, 36);
      if (visorD < 1.2) {
        const aa = Math.max(0, Math.min(1, 0.9 - visorD));
        const vGrad = (px + py) / 512;
        blendPixel(rgba, idx, 32 - vGrad * 14, 35 - vGrad * 14, 44 - vGrad * 16, aa);
      }

      // Two glowing amber eyes (#FF9B32) + cute white sparkle dots
      for (const eyeX of [96, 160]) {
        const ed = Math.hypot((px - eyeX) / 1.0, (py - 138) / 1.12);
        if (ed < 26) {
          const glowA = Math.pow(Math.max(0, 1 - ed / 26), 2.1) * 0.48;
          blendPixel(rgba, idx, 255, 155, 50, glowA);
        }
        if (ed < 16.5) {
          blendPixel(rgba, idx, 255, 155, 50, Math.max(0, Math.min(1, 16.5 - ed)));
        }
        const sp1 = Math.hypot(px - (eyeX - 5.5), py - 131);
        if (sp1 < 4.5) {
          blendPixel(rgba, idx, 255, 251, 235, Math.max(0, Math.min(1, 4.5 - sp1)));
        }
      }

      // Cute warm curved smile
      const mx = px - 128;
      if (Math.abs(mx) <= 15) {
        const curveY = 172 - (mx * mx) * 0.025 + 4;
        const md = Math.abs(py - curveY);
        if (md < 2.8) {
          blendPixel(rgba, idx, 255, 155, 50, Math.max(0, Math.min(1, (2.8 - md) * 0.85)));
        }
      }
    }
  }

  // Encode RGBA -> PNG
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function buildMultiResIco(pngBuffersWithSizes) {
  const count = pngBuffersWithSizes.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // ICO type
  header.writeUInt16LE(count, 4);

  const dirEntries = [];
  let offset = 6 + count * 16;
  for (const { size, png } of pngBuffersWithSizes) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += png.length;
  }
  return Buffer.concat([header, ...dirEntries, ...pngBuffersWithSizes.map((x) => x.png)]);
}

const outDir = path.join(__dirname, "..", "assets");
fs.mkdirSync(outDir, { recursive: true });

const png256 = renderIconPng(256);
const png64 = renderIconPng(64);
const png32 = renderIconPng(32);
const png16 = renderIconPng(16);

fs.writeFileSync(path.join(outDir, "app-icon.png"), png256);
fs.writeFileSync(
  path.join(outDir, "app-icon.ico"),
  buildMultiResIco([
    { size: 256, png: png256 },
    { size: 64, png: png64 },
    { size: 32, png: png32 },
    { size: 16, png: png16 },
  ]),
);
console.log("Generated assets/app-icon.png and assets/app-icon.ico successfully.");
