import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
const BUILTIN_TEXTURE_FRAMES = [18, 24, 24, 12, 15, 24, 18, 18, 18];

function fail(message) {
  throw new Error(message);
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function webpSize(file) {
  const bytes = fs.readFileSync(file);
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP') {
    fail(`${file} 不是 WebP。`);
  }
  const chunk = bytes.toString('ascii', 12, 16);
  if (chunk === 'VP8X')
    return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
  if (chunk === 'VP8L') {
    const bits = bytes.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8 ')
    return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  fail(`${file} 使用未知 WebP 块 ${chunk}。`);
}

function expectSize(file, width, height) {
  const actual = webpSize(file);
  if (actual.width !== width || actual.height !== height) {
    fail(`${file} 尺寸应为 ${width}×${height}，实际为 ${actual.width}×${actual.height}。`);
  }
}

function validateMotion(motion) {
  if (motion?.schemaVersion !== 1 || motion?.renderer !== 'topos-webgl-v1')
    fail('motion.json 必须使用 topos-webgl-v1。');
  if (
    motion.cellWidth !== 192 ||
    motion.cellHeight !== 208 ||
    !Number.isInteger(motion.pixelRatio) ||
    motion.pixelRatio < 1 ||
    motion.pixelRatio > 4
  )
    fail('motion.json 逻辑格或 pixelRatio 无效。');
  if (!Array.isArray(motion.actions) || motion.actions.length !== 9)
    fail('motion.json 必须包含 9 个标准动作。');
  motion.actions.forEach((action, row) => {
    if (action.id !== ACTION_IDS[row] || action.row !== row) fail(`第 ${row} 行动作定义无效。`);
    if (action.strip !== `motion/row-${row}.webp`) fail(`第 ${row} 行条带路径无效。`);
    for (const field of [
      'keyFrameCount',
      'textureFrameCount',
      'loopFrameCount',
      'onceFrameCount',
    ]) {
      if (!Number.isInteger(action[field]) || action[field] < 1)
        fail(`第 ${row} 行 ${field} 无效。`);
    }
    if (
      action.keyFrameCount > action.textureFrameCount ||
      action.loopFrameCount > action.textureFrameCount ||
      action.onceFrameCount > action.textureFrameCount
    )
      fail(`第 ${row} 行播放帧数超过纹理帧数。`);
    if (action.fps < 10 || action.fps > 30) fail(`第 ${row} 行必须使用 10–30 FPS。`);
    if (typeof action.interpolate !== 'boolean' || !Array.isArray(action.blockedBlendFrames))
      fail(`第 ${row} 行混合配置无效。`);
    if (
      action.blockedBlendFrames.some(
        (frame) => !Number.isInteger(frame) || frame < 0 || frame >= action.textureFrameCount - 1,
      )
    )
      fail(`第 ${row} 行 blockedBlendFrames 无效。`);
  });
}

function validatePackage(directory) {
  const manifest = readJson(path.join(directory, 'pet.json'));
  if (manifest.schemaVersion !== 2 || manifest.motion !== 'motion.json')
    fail('新发布包必须使用 Topos schemaVersion 2。');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(manifest.id)) fail('pet id 无效。');
  if (typeof manifest.name !== 'string' || manifest.name.trim() === '') fail('pet name 不能为空。');
  if (typeof manifest.description !== 'string' || manifest.description.trim() === '')
    fail('pet description 不能为空。');
  if (manifest.spritesheet !== 'spritesheet.webp') fail('spritesheet 必须指向 spritesheet.webp。');
  if (
    manifest.columns !== 8 ||
    manifest.rows !== 11 ||
    manifest.cellWidth !== 192 ||
    manifest.cellHeight !== 208
  )
    fail('预览图集几何必须为 8×11、每格 192×208。');
  expectSize(path.join(directory, 'spritesheet.webp'), 1536, 2288);
  const motion = readJson(path.join(directory, 'motion.json'));
  validateMotion(motion);
  for (const action of motion.actions) {
    expectSize(
      path.join(directory, action.strip),
      action.textureFrameCount * 192 * motion.pixelRatio,
      208 * motion.pixelRatio,
    );
  }
  return { manifest, motion };
}

function checkBuiltins(root) {
  const pets = path.join(root, 'packages/topos-app/src/assets/pets');
  const smoothRoot = path.join(pets, 'smooth');
  const ids = fs
    .readdirSync(smoothRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  if (ids.length !== 12) fail(`内置 Topos v2 宠物应为 12 只，实际为 ${ids.length} 只。`);
  for (const id of ids) {
    expectSize(path.join(pets, `${id}.webp`), 1536, 2288);
    for (let row = 0; row < 9; row += 1) {
      const file = path.join(smoothRoot, id, `row-${row}.webp`);
      const size = webpSize(file);
      const pixelRatio = size.height / 208;
      if (!Number.isInteger(pixelRatio) || pixelRatio < 1 || pixelRatio > 4)
        fail(`${file} 的 pixelRatio 无效。`);
      expectSize(file, BUILTIN_TEXTURE_FRAMES[row] * 192 * pixelRatio, 208 * pixelRatio);
    }
  }
  console.log(`已校验 ${ids.length} 只内置宠物、${ids.length * 9} 条 Topos 动作条带。`);
}

function hashFile(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function publish(source, output) {
  const { manifest, motion } = validatePackage(source);
  const destination = path.join(output, manifest.id);
  if (fs.existsSync(destination)) fail(`发布目录已存在：${destination}`);
  fs.mkdirSync(path.join(destination, 'motion'), { recursive: true });
  const files = [
    'pet.json',
    'spritesheet.webp',
    'motion.json',
    ...motion.actions.map((action) => action.strip),
  ];
  for (const relative of files)
    fs.copyFileSync(path.join(source, relative), path.join(destination, relative));
  const release = {
    schemaVersion: 1,
    petId: manifest.id,
    renderer: motion.renderer,
    files: Object.fromEntries(
      files.map((relative) => [relative, hashFile(path.join(destination, relative))]),
    ),
  };
  fs.writeFileSync(path.join(destination, 'release.json'), `${JSON.stringify(release, null, 2)}\n`);
  console.log(`已发布 Topos 宠物包：${destination}`);
}

const [command, first, second] = process.argv.slice(2);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (command === 'check-builtins') checkBuiltins(root);
else if (command === 'check' && first) validatePackage(path.resolve(first));
else if (command === 'publish' && first && second)
  publish(path.resolve(first), path.resolve(second));
else
  fail(
    '用法：pnpm pet:check | pnpm pet:publish check <包目录> | pnpm pet:publish publish <源目录> <输出目录>',
  );
