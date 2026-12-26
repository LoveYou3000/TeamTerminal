/**
 * 生成应用图标全套文件（一个终端提示符 ">_"）。
 *
 *   bun scripts/dev/make-icons.ts
 *
 * 输出：
 * - apps/client/src-tauri/icons/   Tauri 打包需要的 32/128/256 PNG、icon.png、icon.ico
 * - apps/client/src/assets/icon.png  界面里用的 256 图标
 * - apps/client/src-tauri/icons/icon.icns（仅 macOS：借助系统自带的 iconutil）
 *
 * 不依赖任何图像库。修改图形后重新运行即可。
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { deflateSync } from "node:zlib";

const ROOT = `${import.meta.dir}/../..`;
const ICONS_DIR = join(ROOT, "apps/client/src-tauri/icons");

// 设计稿按 1024 绘制，再缩放到目标尺寸。
const DESIGN = 1024;
const SAMPLES = 4;

interface Point {
  x: number;
  y: number;
}

function distanceToSegment(point: Point, from: Point, to: Point): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const lengthSq = dx * dx + dy * dy;
  const t =
    lengthSq === 0
      ? 0
      : Math.max(0, Math.min(1, ((point.x - from.x) * dx + (point.y - from.y) * dy) / lengthSq));
  return Math.hypot(point.x - (from.x + t * dx), point.y - (from.y + t * dy));
}

/** 圆角方形的带符号距离：负数在内部。 */
function roundedSquareDistance(point: Point, half: number, radius: number): number {
  const qx = Math.abs(point.x - DESIGN / 2) - (half - radius);
  const qy = Math.abs(point.y - DESIGN / 2) - (half - radius);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  return outside + Math.min(Math.max(qx, qy), 0) - radius;
}

const STROKE = 92;
const CHEVRON: Point[] = [
  { x: 318, y: 338 },
  { x: 548, y: 512 },
  { x: 318, y: 686 },
];
const UNDERSCORE: Point[] = [
  { x: 618, y: 672 },
  { x: 792, y: 672 },
];

function onGlyph(point: Point): boolean {
  const within = (stroke: Point[]) =>
    distanceToSegment(point, stroke[0] as Point, stroke[1] as Point) <= STROKE / 2;
  return (
    within([CHEVRON[0] as Point, CHEVRON[1] as Point]) ||
    within([CHEVRON[1] as Point, CHEVRON[2] as Point]) ||
    within(UNDERSCORE)
  );
}

/** 渲染一张 size x size 的 RGBA 位图。 */
function renderIcon(size: number): Uint8Array {
  const scale = size / DESIGN;
  const pixels = new Uint8Array(size * size * 4);
  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let background = 0;
      let glyph = 0;
      let red = 0;
      let green = 0;
      let blue = 0;
      for (let sy = 0; sy < SAMPLES; sy += 1) {
        for (let sx = 0; sx < SAMPLES; sx += 1) {
          const point = {
            x: (px + (sx + 0.5) / SAMPLES) / scale,
            y: (py + (sy + 0.5) / SAMPLES) / scale,
          };
          if (roundedSquareDistance(point, 468, 210) > 0) {
            continue;
          }
          background += 1;
          if (onGlyph(point)) {
            glyph += 1;
          } else {
            const t = (point.x + point.y) / (DESIGN * 2);
            red += Math.round(37 + (13 - 37) * t);
            green += Math.round(99 + (61 - 99) * t);
            blue += Math.round(235 + (148 - 235) * t);
          }
        }
      }
      if (background === 0) {
        continue;
      }
      const index = (py * size + px) * 4;
      if (glyph > 0) {
        // 字形为白色，按覆盖率与底色混合。
        const k = glyph / background;
        const rest = background - glyph || 1;
        pixels[index] = Math.round((red / rest) * (1 - k) + 255 * k);
        pixels[index + 1] = Math.round((green / rest) * (1 - k) + 255 * k);
        pixels[index + 2] = Math.round((blue / rest) * (1 - k) + 255 * k);
      } else {
        pixels[index] = red / background;
        pixels[index + 1] = green / background;
        pixels[index + 2] = blue / background;
      }
      pixels[index + 3] = Math.round((background / (SAMPLES * SAMPLES)) * 255);
    }
  }
  return pixels;
}

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc = (crcTable[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typeBytes = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBytes, Buffer.from(data)])));
  return Buffer.concat([length, typeBytes, Buffer.from(data), crc]);
}

function encodePng(size: number, pixels: Uint8Array): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // 位深
  header[9] = 6; // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y += 1) {
    raw[y * (size * 4 + 1)] = 0; // 过滤器：None
    Buffer.from(pixels.buffer, y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", new Uint8Array(deflateSync(raw, { level: 9 }))),
    chunk("IEND", new Uint8Array()),
  ]);
}

/** ICO 容器：每张图直接内嵌 PNG（Vista 起支持）。 */
function encodeIco(images: Buffer[]): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const entries: Buffer[] = [];
  let offset = 6 + images.length * 16;
  for (const image of images) {
    const size = image.readUInt32BE(16);
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(image.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += image.length;
  }
  return Buffer.concat([header, ...entries, ...images]);
}

function write(path: string, data: Buffer): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
  console.log(`已生成 ${path}（${data.length} 字节）`);
}

rmSync(ICONS_DIR, { recursive: true, force: true });
mkdirSync(ICONS_DIR, { recursive: true });

const png = (size: number) => encodePng(size, renderIcon(size));

write(join(ICONS_DIR, "32x32.png"), png(32));
write(join(ICONS_DIR, "128x128.png"), png(128));
write(join(ICONS_DIR, "128x128@2x.png"), png(256));
write(join(ICONS_DIR, "icon.png"), png(512));
write(join(ROOT, "apps/client/src/assets/icon.png"), png(256));
write(join(ICONS_DIR, "icon.ico"), encodeIco([16, 32, 48, 64, 128, 256].map(png)));

// macOS 的 icns 用系统自带的 iconutil 生成；其他系统跳过（CI 的 macOS runner 上会有）。
if (process.platform === "darwin") {
  const iconset = join(ICONS_DIR, "app.iconset");
  mkdirSync(iconset, { recursive: true });
  const names: [number, string][] = [
    [16, "icon_16x16.png"],
    [32, "icon_16x16@2x.png"],
    [32, "icon_32x32.png"],
    [64, "icon_32x32@2x.png"],
    [128, "icon_128x128.png"],
    [256, "icon_128x128@2x.png"],
    [256, "icon_256x256.png"],
    [512, "icon_256x256@2x.png"],
    [512, "icon_512x512.png"],
    [1024, "icon_512x512@2x.png"],
  ];
  for (const [size, name] of names) {
    write(join(iconset, name), png(size));
  }
  const result = Bun.spawnSync([
    "iconutil",
    "-c",
    "icns",
    iconset,
    "-o",
    join(ICONS_DIR, "icon.icns"),
  ]);
  if (result.exitCode !== 0) {
    throw new Error(`iconutil 生成 icns 失败：${result.stderr.toString()}`);
  }
  rmSync(iconset, { recursive: true, force: true });
  const icns = Bun.file(join(ICONS_DIR, "icon.icns"));
  console.log(
    `已生成 ${icns.name}（${(await icns.exists()) ? (await icns.arrayBuffer()).byteLength : 0} 字节）`,
  );
}
