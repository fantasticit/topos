#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';

const CELL_WIDTH = 384;
const CELL_HEIGHT = 416;
const TEXTURE_COLUMNS = 4;
const FRAME_COUNT = 12;
const CONTENT_PADDING = 8;

function cliOptions(argv) {
  const values = new Map();
  for (let index = 0; index < argv.length; index += 2) {
    values.set(argv[index], argv[index + 1]);
  }
  const input = values.get('--input');
  const output = values.get('--output');
  const mirrorOutput = values.get('--mirror-output');
  const qaDirectory = values.get('--qa');
  if (input === undefined || output === undefined || qaDirectory === undefined) {
    throw new Error('用法：assemble-pet-motion-strip --input <png> --output <webp> --qa <目录>');
  }
  return { input, output, qaDirectory, mirrorOutput };
}

function suspiciousFringe(red, green, blue) {
  return red > 170 && red > green * 1.35 && (blue > green * 1.18 || red > blue * 1.3);
}

function hasTransparentNeighbour(data, width, height, x, y) {
  for (let offsetY = -12; offsetY <= 12; offsetY += 1) {
    for (let offsetX = -12; offsetX <= 12; offsetX += 1) {
      const sampleX = x + offsetX;
      const sampleY = y + offsetY;
      if (sampleX < 0 || sampleY < 0 || sampleX >= width || sampleY >= height) {
        continue;
      }
      if (data[(sampleY * width + sampleX) * 4 + 3] < 24) {
        return true;
      }
    }
  }
  return false;
}

function cleanNeighbour(data, width, height, x, y) {
  for (let radius = 1; radius <= 16; radius += 1) {
    for (let offsetY = -radius; offsetY <= radius; offsetY += 1) {
      for (let offsetX = -radius; offsetX <= radius; offsetX += 1) {
        if (Math.abs(offsetX) !== radius && Math.abs(offsetY) !== radius) {
          continue;
        }
        const sampleX = x + offsetX;
        const sampleY = y + offsetY;
        if (sampleX < 0 || sampleY < 0 || sampleX >= width || sampleY >= height) {
          continue;
        }
        const sample = (sampleY * width + sampleX) * 4;
        if (
          data[sample + 3] > 220 &&
          !suspiciousFringe(data[sample], data[sample + 1], data[sample + 2])
        ) {
          return [data[sample], data[sample + 1], data[sample + 2]];
        }
      }
    }
  }
  return undefined;
}

async function removeGeneratedFringe(frame) {
  const { data, info } = await sharp(frame)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const cleaned = Buffer.from(data);
  for (let offset = 3; offset < cleaned.length; offset += 4) {
    if (cleaned[offset] < 96) {
      cleaned[offset] = 0;
    }
  }
  for (let y = 0; y < info.height; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      const offset = (y * info.width + x) * 4;
      if (
        cleaned[offset + 3] === 0 ||
        !suspiciousFringe(cleaned[offset], cleaned[offset + 1], cleaned[offset + 2]) ||
        !hasTransparentNeighbour(cleaned, info.width, info.height, x, y)
      ) {
        continue;
      }
      const replacement = cleanNeighbour(cleaned, info.width, info.height, x, y);
      if (replacement !== undefined) {
        cleaned[offset] = replacement[0];
        cleaned[offset + 1] = replacement[1];
        cleaned[offset + 2] = replacement[2];
      } else {
        cleaned[offset + 3] = 0;
      }
    }
  }
  return sharp(cleaned, {
    raw: { width: info.width, height: info.height, channels: 4 },
  })
    .png()
    .toBuffer();
}

async function normalizedFrame(source, sourceWidth, sourceHeight, index) {
  const sourceColumns = 4;
  const sourceRows = 3;
  const slotWidth = Math.floor(sourceWidth / sourceColumns);
  const slotHeight = Math.floor(sourceHeight / sourceRows);
  const left = (index % sourceColumns) * slotWidth;
  const top = Math.floor(index / sourceColumns) * slotHeight;
  const width = index % sourceColumns === sourceColumns - 1 ? sourceWidth - left : slotWidth;
  const height =
    Math.floor(index / sourceColumns) === sourceRows - 1 ? sourceHeight - top : slotHeight;
  const slot = await sharp(source).extract({ left, top, width, height }).png().toBuffer();
  const extracted = await sharp(slot)
    .trim({ background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  const cleaned = await removeGeneratedFringe(extracted);
  return sharp(cleaned)
    .resize(CELL_WIDTH - CONTENT_PADDING * 2, CELL_HEIGHT - CONTENT_PADDING * 2, {
      fit: 'contain',
      position: 'south',
      withoutEnlargement: false,
      kernel: sharp.kernel.lanczos3,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .extend({
      top: CONTENT_PADDING,
      bottom: CONTENT_PADDING,
      left: CONTENT_PADDING,
      right: CONTENT_PADDING,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer();
}

async function assertSafeCellMargins(input, width, height) {
  const { data } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const slotWidth = Math.floor(width / 4);
  const slotHeight = Math.floor(height / 3);
  const margin = Math.max(4, Math.floor(Math.min(slotWidth, slotHeight) * 0.02));
  for (let index = 0; index < FRAME_COUNT; index += 1) {
    const left = (index % 4) * slotWidth;
    const top = Math.floor(index / 4) * slotHeight;
    const right = index % 4 === 3 ? width : left + slotWidth;
    const bottom = Math.floor(index / 4) === 2 ? height : top + slotHeight;
    let edgePixels = 0;
    for (let y = top; y < bottom; y += 1) {
      for (let x = left; x < right; x += 1) {
        // 生成器会把脚底与下一行动画的顶部贴在同一条基线上；这里只拦截会串入相邻帧的横向越界。
        const nearEdge = x - left < margin || right - x <= margin;
        if (nearEdge && data[(y * width + x) * 4 + 3] >= 96) {
          edgePixels += 1;
        }
      }
    }
    if (edgePixels > 64) {
      throw new Error(
        `第 ${String(index + 1)} 帧触碰单元格边界（${String(edgePixels)} 个像素），不能安全装配`,
      );
    }
  }
}

async function assemble({ input, output, qaDirectory, mirrorOutput }) {
  const metadata = await sharp(input).metadata();
  if (metadata.width === undefined || metadata.height === undefined) {
    throw new Error(`无法读取动作源尺寸：${input}`);
  }
  await assertSafeCellMargins(input, metadata.width, metadata.height);
  const frames = [];
  for (let index = 0; index < FRAME_COUNT; index += 1) {
    frames.push(await normalizedFrame(input, metadata.width, metadata.height, index));
  }
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.mkdirSync(qaDirectory, { recursive: true });
  await Promise.all(
    frames.map((frame, index) =>
      fs.promises.writeFile(
        path.join(qaDirectory, `frame-${String(index).padStart(2, '0')}.png`),
        frame,
      ),
    ),
  );
  const composites = frames.map((inputFrame, index) => ({
    input: inputFrame,
    left: (index % TEXTURE_COLUMNS) * CELL_WIDTH,
    top: Math.floor(index / TEXTURE_COLUMNS) * CELL_HEIGHT,
  }));
  const canvas = sharp({
    create: {
      width: TEXTURE_COLUMNS * CELL_WIDTH,
      height: Math.ceil(FRAME_COUNT / TEXTURE_COLUMNS) * CELL_HEIGHT,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  }).composite(composites);
  await canvas.clone().webp({ quality: 94, alphaQuality: 100, effort: 6 }).toFile(output);
  await canvas.clone().png().toFile(path.join(qaDirectory, 'contact-sheet.png'));
  if (mirrorOutput !== undefined) {
    const mirroredFrames = await Promise.all(
      frames.map((frame) => sharp(frame).flop().png().toBuffer()),
    );
    const mirrored = mirroredFrames.map((inputFrame, index) => ({
      input: inputFrame,
      left: (index % TEXTURE_COLUMNS) * CELL_WIDTH,
      top: Math.floor(index / TEXTURE_COLUMNS) * CELL_HEIGHT,
    }));
    fs.mkdirSync(path.dirname(mirrorOutput), { recursive: true });
    await sharp({
      create: {
        width: TEXTURE_COLUMNS * CELL_WIDTH,
        height: Math.ceil(FRAME_COUNT / TEXTURE_COLUMNS) * CELL_HEIGHT,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    })
      .composite(mirrored)
      .webp({ quality: 94, alphaQuality: 100, effort: 6 })
      .toFile(mirrorOutput);
  }
}

const invoked =
  process.argv[1] !== undefined && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (invoked) {
  await assemble(cliOptions(process.argv.slice(2)));
}

export { assemble, assertSafeCellMargins, removeGeneratedFringe };
