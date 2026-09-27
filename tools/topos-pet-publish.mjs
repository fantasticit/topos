import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
const MAX_TEXTURE_SIZE = 16_384;
const BUILTIN_PET_COUNT = 20;

function fail(message) {
  throw new Error(message);
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function assertCompleteWebpChunks(bytes, file) {
  let offset = 12;
  let hasImagePayload = false;
  while (offset + 8 <= bytes.length) {
    const type = bytes.toString('ascii', offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const end = offset + 8 + size;
    if (end > bytes.length) {
      fail(`${file} 包含截断的 WebP 数据块。`);
    }
    if (type === 'VP8 ') {
      const frame = offset + 8;
      const partitionSize =
        (bytes[frame] >> 5) | (bytes[frame + 1] << 3) | (bytes[frame + 2] << 11);
      hasImagePayload ||= Boolean(
        size >= 10 &&
        (bytes[frame] & 1) === 0 &&
        bytes[frame + 3] === 0x9d &&
        bytes[frame + 4] === 0x01 &&
        bytes[frame + 5] === 0x2a &&
        partitionSize > 0 &&
        10 + partitionSize < size,
      );
    } else if (type === 'VP8L') {
      const frame = offset + 8;
      hasImagePayload ||= Boolean(
        size > 10 && bytes[frame] === 0x2f && ((bytes.readUInt32LE(frame + 1) >>> 29) & 0x7) === 0,
      );
    }
    offset = end + (size % 2);
  }
  if (offset !== bytes.length || !hasImagePayload) {
    fail(`${file} 缺少完整的 WebP 图像数据。`);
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
    fail(`${file} 不是 WebP。`);
  }
  assertCompleteWebpChunks(bytes, file);
  const chunk = bytes.toString('ascii', 12, 16);
  if (chunk === 'VP8X') {
    return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
  }
  if (chunk === 'VP8L') {
    const bits = bytes.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8 ') {
    return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  }
  fail(`${file} 使用未知 WebP 块 ${chunk}。`);
}

async function expectSize(file, width, height) {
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

function validateTextureLayout(action, row, pixelRatio) {
  const textureColumns = action.textureColumns ?? action.textureFrameCount;
  if (
    !Number.isInteger(textureColumns) ||
    textureColumns < 1 ||
    textureColumns > action.textureFrameCount
  ) {
    fail(`第 ${row} 行 textureColumns 无效。`);
  }
  const textureRows = Math.ceil(action.textureFrameCount / textureColumns);
  if (
    textureColumns * 192 * pixelRatio > MAX_TEXTURE_SIZE ||
    textureRows * 208 * pixelRatio > MAX_TEXTURE_SIZE
  ) {
    fail(`第 ${row} 行纹理尺寸超过 ${MAX_TEXTURE_SIZE} 像素。`);
  }
}

function validatePlayback(action, row) {
  if (typeof action.fps !== 'number' || action.fps < 3 || action.fps > 30) {
    fail(`第 ${row} 行必须使用数值型 3–30 FPS。`);
  }
  if (typeof action.interpolate !== 'boolean' || !Array.isArray(action.blockedBlendFrames)) {
    fail(`第 ${row} 行混合配置无效。`);
  }
  if (action.interpolate || action.blockedBlendFrames.length > 0) {
    fail(`第 ${row} 行必须使用独立关键帧，不得启用整帧混合。`);
  }
  if (
    action.blockedBlendFrames.some(
      (frame) => !Number.isInteger(frame) || frame < 0 || frame >= action.textureFrameCount - 1,
    )
  ) {
    fail(`第 ${row} 行 blockedBlendFrames 无效。`);
  }
}

function validateMotionAction(action, row, pixelRatio) {
  if (action.id !== ACTION_IDS[row] || action.row !== row) {
    fail(`第 ${row} 行动作定义无效。`);
  }
  if (action.strip !== `motion/row-${row}.webp`) {
    fail(`第 ${row} 行条带路径无效。`);
  }
  for (const field of ['keyFrameCount', 'textureFrameCount', 'loopFrameCount', 'onceFrameCount']) {
    if (!Number.isInteger(action[field]) || action[field] < 1) {
      fail(`第 ${row} 行 ${field} 无效。`);
    }
  }
  if (action.keyFrameCount > 8) {
    fail(`第 ${row} 行 keyFrameCount 不能超过降级图集的 8 列。`);
  }
  if (
    action.keyFrameCount > action.textureFrameCount ||
    action.loopFrameCount > action.textureFrameCount ||
    action.onceFrameCount > action.textureFrameCount
  ) {
    fail(`第 ${row} 行播放帧数超过纹理帧数。`);
  }
  validateTextureLayout(action, row, pixelRatio);
  validatePlayback(action, row);
}

function validateVideoMotion(motion) {
  if (!Array.isArray(motion.actions) || motion.actions.length !== 9) {
    fail('motion.json 必须包含 9 个标准动作。');
  }
  motion.actions.forEach((action, row) => {
    if (action.id !== ACTION_IDS[row] || action.row !== row) {
      fail(`第 ${row} 个视频动作必须是 ${ACTION_IDS[row]}。`);
    }
    if (action.src !== `motion/row-${row}.webm`) {
      fail(`第 ${row} 个视频动作必须使用独立 WebM 文件。`);
    }
    if (action.poster !== `motion/poster-${row}.webp`) {
      fail(`第 ${row} 个视频动作的 poster 路径无效。`);
    }
  });
}

function validateMotion(motion) {
  if (motion?.schemaVersion !== 1) {
    fail('motion.json 的 schemaVersion 必须为 1。');
  }
  if (motion.renderer === 'topos-video-v1') {
    validateVideoMotion(motion);
    return;
  }
  if (motion.renderer !== 'topos-webgl-v1') {
    fail('motion.json 必须使用 topos-video-v1 或 topos-webgl-v1。');
  }
  if (
    motion.cellWidth !== 192 ||
    motion.cellHeight !== 208 ||
    !Number.isInteger(motion.pixelRatio) ||
    motion.pixelRatio < 1 ||
    motion.pixelRatio > 4
  ) {
    fail('motion.json 逻辑格或 pixelRatio 无效。');
  }
  if (!Array.isArray(motion.actions) || motion.actions.length !== 9) {
    fail('motion.json 必须包含 9 个标准动作。');
  }
  motion.actions.forEach((action, row) => {
    validateMotionAction(action, row, motion.pixelRatio);
  });
}

function expectWebm(file) {
  const bytes = fs.readFileSync(file);
  if (
    bytes.length < 4 ||
    bytes[0] !== 0x1a ||
    bytes[1] !== 0x45 ||
    bytes[2] !== 0xdf ||
    bytes[3] !== 0xa3
  ) {
    fail(`${file} 不是有效的 WebM 容器。`);
  }
}

async function validatePackage(directory) {
  const manifest = readJson(path.join(directory, 'pet.json'));
  if (manifest.schemaVersion !== 2 || manifest.motion !== 'motion.json') {
    fail('新发布包必须使用 Topos schemaVersion 2。');
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(manifest.id)) {
    fail('pet id 无效。');
  }
  if (typeof manifest.name !== 'string' || manifest.name.trim() === '') {
    fail('pet name 不能为空。');
  }
  if (typeof manifest.description !== 'string' || manifest.description.trim() === '') {
    fail('pet description 不能为空。');
  }
  if (manifest.spritesheet !== 'spritesheet.webp') {
    fail('spritesheet 必须指向 spritesheet.webp。');
  }
  if (
    manifest.columns !== 8 ||
    manifest.rows !== 11 ||
    manifest.cellWidth !== 192 ||
    manifest.cellHeight !== 208
  ) {
    fail('预览图集几何必须为 8×11、每格 192×208。');
  }
  await expectSize(path.join(directory, 'spritesheet.webp'), 1536, 2288);
  const motion = readJson(path.join(directory, 'motion.json'));
  validateMotion(motion);
  if (motion.renderer === 'topos-video-v1') {
    for (const action of motion.actions) {
      expectWebm(path.join(directory, action.src));
      await expectSize(path.join(directory, action.poster), 192, 208);
    }
  } else {
    for (const action of motion.actions) {
      const textureColumns = action.textureColumns ?? action.textureFrameCount;
      await expectSize(
        path.join(directory, action.strip),
        textureColumns * 192 * motion.pixelRatio,
        Math.ceil(action.textureFrameCount / textureColumns) * 208 * motion.pixelRatio,
      );
    }
  }
  return { manifest, motion };
}

async function checkBuiltins(root) {
  const pets = path.join(root, 'packages/topos-app/src/assets/pets');
  const ids = fs
    .readdirSync(pets, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.webp'))
    .map((entry) => entry.name.slice(0, -'.webp'.length))
    .sort();
  if (ids.length !== BUILTIN_PET_COUNT) {
    fail(`内置 Topos v2 宠物应为 ${BUILTIN_PET_COUNT} 只，实际为 ${ids.length} 只。`);
  }
  const catalog = fs.readFileSync(
    path.join(root, 'packages/topos-app/src/features/preferences/model/desktop-pet-catalog.ts'),
    'utf8',
  );
  if (!/function builtInPet[\s\S]*?schemaVersion:\s*2,/u.test(catalog)) {
    fail('内置宠物目录必须声明 schemaVersion 2。');
  }
  for (const id of ids) {
    if (!catalog.includes(`builtInPet('${id}'`)) {
      fail(`内置目录未登记 ${id}。`);
    }
    await expectSize(path.join(pets, `${id}.webp`), 1536, 2288);
  }
  console.log(`已校验 ${ids.length} 只内置宠物的独立关键帧图集。`);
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
  fs.mkdirSync(path.join(staging, 'motion'), { recursive: true });
  const files = [
    'pet.json',
    'spritesheet.webp',
    'motion.json',
    ...(motion.renderer === 'topos-video-v1'
      ? motion.actions.flatMap((action) => [action.src, action.poster])
      : motion.actions.map((action) => action.strip)),
  ];
  try {
    for (const relative of files) {
      fs.copyFileSync(path.join(source, relative), path.join(staging, relative));
    }
    const release = {
      schemaVersion: 1,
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
  console.log(`已发布 Topos 宠物包：${destination}`);
}

const [command, first, second] = process.argv.slice(2);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (command === 'check-builtins') {
  await checkBuiltins(root);
} else if (command === 'check' && first) {
  await validatePackage(path.resolve(first));
} else if (command === 'publish' && first && second) {
  await publish(path.resolve(first), path.resolve(second));
} else {
  fail(
    '用法：pnpm pet:check | pnpm pet:publish check <包目录> | pnpm pet:publish publish <源目录> <输出目录>',
  );
}
