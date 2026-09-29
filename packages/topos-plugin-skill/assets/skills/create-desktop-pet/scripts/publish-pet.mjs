#!/usr/bin/env node

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const ACTION_IDS = [
  'idle',
  'run-right',
  'run-left',
  'wave',
  'jump',
  'failed',
  'waiting',
  'working',
  'review',
];
const CELL_WIDTH = 192;
const CELL_HEIGHT = 208;
const MAX_TEXTURE_SIZE = 16_384;

function fail(message) {
  throw new Error(message);
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    fail(`${file} 不是有效 JSON：${error instanceof Error ? error.message : String(error)}`);
  }
}

function webpSize(file) {
  const bytes = fs.readFileSync(file);
  if (
    bytes.length < 30 ||
    bytes.toString('ascii', 0, 4) !== 'RIFF' ||
    bytes.toString('ascii', 8, 12) !== 'WEBP' ||
    bytes.readUInt32LE(4) + 8 !== bytes.length
  ) {
    fail(`${file} 不是完整的 WebP。`);
  }

  let offset = 12;
  let size;
  let hasImagePayload = false;
  while (offset + 8 <= bytes.length) {
    const type = bytes.toString('ascii', offset, offset + 4);
    const chunkSize = bytes.readUInt32LE(offset + 4);
    const payload = offset + 8;
    const end = payload + chunkSize;
    if (end > bytes.length) {
      fail(`${file} 包含截断的 ${type} 数据块。`);
    }
    if (type === 'VP8X' && chunkSize >= 10) {
      size ??= {
        width: bytes.readUIntLE(payload + 4, 3) + 1,
        height: bytes.readUIntLE(payload + 7, 3) + 1,
      };
    } else if (type === 'VP8L' && chunkSize >= 5 && bytes[payload] === 0x2f) {
      const bits = bytes.readUInt32LE(payload + 1);
      size ??= { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
      hasImagePayload ||= chunkSize > 10 && ((bits >>> 29) & 0x7) === 0;
    } else if (
      type === 'VP8 ' &&
      chunkSize >= 10 &&
      bytes[payload + 3] === 0x9d &&
      bytes[payload + 4] === 0x01 &&
      bytes[payload + 5] === 0x2a
    ) {
      size ??= {
        width: bytes.readUInt16LE(payload + 6) & 0x3fff,
        height: bytes.readUInt16LE(payload + 8) & 0x3fff,
      };
      const partitionSize =
        (bytes[payload] >> 5) | (bytes[payload + 1] << 3) | (bytes[payload + 2] << 11);
      hasImagePayload ||=
        (bytes[payload] & 1) === 0 && partitionSize > 0 && 10 + partitionSize < chunkSize;
    }
    offset = end + (chunkSize % 2);
  }
  if (offset !== bytes.length || size === undefined || !hasImagePayload) {
    fail(`${file} 缺少完整的 WebP 图像数据。`);
  }
  return size;
}

async function expectSize(file, width, height) {
  if (!fs.existsSync(file)) {
    fail(`缺少文件：${file}`);
  }
  const actual = webpSize(file);
  if (actual.width !== width || actual.height !== height) {
    fail(`${file} 尺寸应为 ${width}×${height}，实际为 ${actual.width}×${actual.height}。`);
  }
  try {
    const decoded = await sharp(file).raw().toBuffer({ resolveWithObject: true });
    if (decoded.info.width !== width || decoded.info.height !== height) {
      fail(
        `${file} 解码尺寸应为 ${width}×${height}，实际为 ${decoded.info.width}×${decoded.info.height}。`,
      );
    }
  } catch (error) {
    fail(`${file} 无法解码为 WebP：${error instanceof Error ? error.message : String(error)}`);
  }
}

function positiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

function rejectVersionFields(value, file) {
  const fields = new Set(['version', 'schemaVersion', 'spriteVersionNumber']);
  const visit = (current, path = '', seen = new Set()) => {
    if (typeof current !== 'object' || current === null || seen.has(current)) {
      return undefined;
    }
    seen.add(current);
    for (const [key, child] of Object.entries(current)) {
      let childPath = `${path}.${key}`;
      if (Array.isArray(current)) {
        childPath = `${path}[${key}]`;
      } else if (path === '') {
        childPath = key;
      }
      if (fields.has(key)) {
        return childPath;
      }
      const nested = visit(child, childPath, seen);
      if (nested !== undefined) {
        return nested;
      }
    }
    return undefined;
  };
  const field = visit(value);
  if (field !== undefined) {
    fail(`宠物包没有格式版本；请从 ${file} 删除 ${field}。`);
  }
}

function validateManifest(manifest) {
  if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) {
    fail('pet.json 必须是对象。');
  }
  rejectVersionFields(manifest, 'pet.json');
  if (typeof manifest.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(manifest.id)) {
    fail('pet.json 的 id 只能使用小写字母、数字和连字符。');
  }
  if (typeof manifest.name !== 'string' || manifest.name.trim() === '') {
    fail('pet.json 的 name 不能为空。');
  }
  if (typeof manifest.description !== 'string' || manifest.description.trim() === '') {
    fail('pet.json 的 description 不能为空。');
  }
  if (manifest.spritesheet !== 'spritesheet.webp' || manifest.motion !== 'motion.json') {
    fail('pet.json 必须引用 spritesheet.webp 与 motion.json。');
  }
  if (
    manifest.columns !== 8 ||
    manifest.rows !== 11 ||
    manifest.cellWidth !== CELL_WIDTH ||
    manifest.cellHeight !== CELL_HEIGHT
  ) {
    fail('pet.json 的预览图集必须为 8×11、每格 192×208。');
  }
}

function validateAction(action, row, pixelRatio) {
  if (typeof action !== 'object' || action === null || Array.isArray(action)) {
    fail(`动作 ${row} 必须是对象。`);
  }
  rejectVersionFields(action, `motion.json 动作 ${row}`);
  if (action.id !== ACTION_IDS[row] || action.row !== row) {
    fail(`动作 ${row} 必须是 ${ACTION_IDS[row]}。`);
  }
  if (action.strip !== `motion/row-${row}.webp`) {
    fail(`动作 ${row} 的 strip 路径无效。`);
  }
  for (const field of ['keyFrameCount', 'textureFrameCount', 'loopFrameCount', 'onceFrameCount']) {
    if (!positiveInteger(action[field])) {
      fail(`动作 ${row} 的 ${field} 必须是正整数。`);
    }
  }
  if (action.keyFrameCount > 8) {
    fail(`动作 ${row} 的 keyFrameCount 不能超过 8。`);
  }
  if (
    action.keyFrameCount > action.textureFrameCount ||
    action.loopFrameCount > action.textureFrameCount ||
    action.onceFrameCount > action.textureFrameCount
  ) {
    fail(`动作 ${row} 的播放帧数不能超过纹理帧数。`);
  }
  if (typeof action.fps !== 'number' || action.fps < 24 || action.fps > 30) {
    fail(`动作 ${row} 必须使用 24–30 FPS。`);
  }
  if (action.textureFrameCount < action.fps) {
    fail(`动作 ${row} 至少需要一秒纹理帧。`);
  }
  if (action.interpolate !== false || !Array.isArray(action.blockedBlendFrames)) {
    fail(`动作 ${row} 必须关闭插值并提供 blockedBlendFrames。`);
  }
  if (action.blockedBlendFrames.length !== 0) {
    fail(`动作 ${row} 的 blockedBlendFrames 必须为空。`);
  }

  const columns = action.textureColumns ?? action.textureFrameCount;
  if (!positiveInteger(columns) || columns > action.textureFrameCount) {
    fail(`动作 ${row} 的 textureColumns 无效。`);
  }
  const width = columns * CELL_WIDTH * pixelRatio;
  const height = Math.ceil(action.textureFrameCount / columns) * CELL_HEIGHT * pixelRatio;
  if (width > MAX_TEXTURE_SIZE || height > MAX_TEXTURE_SIZE) {
    fail(`动作 ${row} 的纹理尺寸超过 ${MAX_TEXTURE_SIZE} 像素。`);
  }
  return { file: action.strip, width, height };
}

function validateMotion(motion) {
  if (typeof motion !== 'object' || motion === null || Array.isArray(motion)) {
    fail('motion.json 必须是对象。');
  }
  rejectVersionFields(motion, 'motion.json');
  if (motion.renderer !== 'topos-webgl') {
    fail('motion.json 必须使用 topos-webgl。');
  }
  if (
    motion.cellWidth !== CELL_WIDTH ||
    motion.cellHeight !== CELL_HEIGHT ||
    !positiveInteger(motion.pixelRatio) ||
    motion.pixelRatio > 4
  ) {
    fail('motion.json 的逻辑格或 pixelRatio 无效。');
  }
  if (!Array.isArray(motion.actions) || motion.actions.length !== ACTION_IDS.length) {
    fail('motion.json 必须按固定顺序包含 9 个动作。');
  }
  return motion.actions.map((action, row) => validateAction(action, row, motion.pixelRatio));
}

async function validatePackage(directory) {
  const manifest = readJson(path.join(directory, 'pet.json'));
  validateManifest(manifest);
  await expectSize(path.join(directory, 'spritesheet.webp'), 1536, 2288);
  const motion = readJson(path.join(directory, 'motion.json'));
  const textures = validateMotion(motion);
  for (const texture of textures) {
    await expectSize(path.join(directory, texture.file), texture.width, texture.height);
  }
  return { manifest, motion };
}

function hashFile(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

async function publish(source, output) {
  const { manifest, motion } = await validatePackage(source);
  const destination = path.join(output, manifest.id);
  if (fs.existsSync(destination)) {
    fail(`发布目录已存在：${destination}`);
  }
  fs.mkdirSync(output, { recursive: true });
  const staging = fs.mkdtempSync(path.join(output, `.${manifest.id}-publish-`));
  const files = [
    'pet.json',
    'spritesheet.webp',
    'motion.json',
    ...motion.actions.map((action) => action.strip),
  ];
  try {
    fs.mkdirSync(path.join(staging, 'motion'));
    for (const relative of files) {
      fs.copyFileSync(path.join(source, relative), path.join(staging, relative));
    }
    const release = {
      petId: manifest.id,
      renderer: motion.renderer,
      files: Object.fromEntries(
        files.map((relative) => [relative, hashFile(path.join(staging, relative))]),
      ),
    };
    fs.writeFileSync(path.join(staging, 'release.json'), `${JSON.stringify(release, null, 2)}\n`);
    fs.renameSync(staging, destination);
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw error;
  }
  return destination;
}

async function main() {
  const [command, sourceArg, outputArg] = process.argv.slice(2);
  if ((command !== 'check' && command !== 'publish') || sourceArg === undefined) {
    fail('用法：publish-pet.mjs check <宠物目录> | publish-pet.mjs publish <宠物目录> <输出目录>');
  }
  const source = path.resolve(sourceArg);
  if (command === 'check') {
    await validatePackage(source);
    console.log(`宠物包校验通过：${source}`);
    return;
  }
  if (outputArg === undefined) {
    fail('publish 命令缺少输出目录。');
  }
  console.log(`宠物包已发布：${await publish(source, path.resolve(outputArg))}`);
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
