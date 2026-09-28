/**
 * 内置桌宠关键帧审计：找出运行时不该播的坏帧，生成 `builtin-keyframe-fixes.ts`。
 *
 * 两条判据（量化依据见 change `topos-desktop-pet-choreography` 的 S1 v2）：
 *
 * 1. **假跳**：跳跃行所有关键帧的脚底都没有离开待机脚底线（抬升 < 3% 格高）。这类素材是逐帧按
 *    包围盒拉到满高的——人物被放大 1.2–1.7 倍、却不离地，播出来是「膨胀一下」。运行时改用程序化跳跃。
 * 2. **镜头推近**：除待机、跑步、跳跃以外的动作行里，人物不透明面积超过待机首帧 1.18 倍的关键帧。
 *    这些帧是生成时镜头突然推近（头部变大），运行时从播放序列里剔除。
 *
 * 用法：`node tools/audit-pet-keyframes.mjs`（写入）/ `--check`（与已提交结果不一致时退出码 1）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import prettier from 'prettier';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const petsDir = path.join(root, 'packages/topos-plugin-desktop-pet/assets/pets');
const output = path.join(
  root,
  'packages/topos-plugin-desktop-pet/src/browser/builtin-keyframe-fixes.ts',
);
const ROWS = [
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
const KEY_FRAMES = [6, 8, 8, 4, 5, 8, 6, 6, 6];
const ALPHA = 40;
const FAKE_JUMP_LIFT = 0.03;
const ZOOM_AREA = 1.18;
const CHECKED_ROWS = ['wave', 'failed', 'waiting', 'working', 'review'];

async function atlasOf(id) {
  const hd = path.join(petsDir, 'hd', `${id}.webp`);
  const file = fs.existsSync(hd) ? hd : path.join(petsDir, `${id}.webp`);
  const { data, info } = await sharp(file)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, cellWidth: info.width / 8, cellHeight: info.height / 11 };
}

/** 一格的不透明面积与脚底线（最低不透明行）。 */
function measure(atlas, row, column) {
  const { data, width, cellWidth, cellHeight } = atlas;
  let area = 0;
  let bottom = -1;
  for (let y = 0; y < cellHeight; y += 1) {
    const offset = ((row * cellHeight + y) * width + column * cellWidth) * 4;
    for (let x = 0; x < cellWidth; x += 1) {
      if (data[offset + x * 4 + 3] > ALPHA) {
        area += 1;
        bottom = y;
      }
    }
  }
  return { area, bottom };
}

async function auditPet(id) {
  const atlas = await atlasOf(id);
  const idle = measure(atlas, 0, 0);
  const jumpRow = ROWS.indexOf('jump');
  const lifts = Array.from({ length: KEY_FRAMES[jumpRow] }, (_value, column) => {
    const frame = measure(atlas, jumpRow, column);
    return (idle.bottom - frame.bottom) / atlas.cellHeight;
  });
  const drop = {};
  for (const name of CHECKED_ROWS) {
    const row = ROWS.indexOf(name);
    const frames = Array.from({ length: KEY_FRAMES[row] }, (_value, column) => column).filter(
      (column) => measure(atlas, row, column).area / idle.area > ZOOM_AREA,
    );
    if (frames.length > 0 && frames.length < KEY_FRAMES[row]) {
      drop[name] = frames;
    }
  }
  return { fakeJump: Math.max(...lifts) < FAKE_JUMP_LIFT, drop };
}

async function render() {
  const ids = fs
    .readdirSync(petsDir)
    .filter((file) => file.endsWith('.webp'))
    .map((file) => file.slice(0, -'.webp'.length))
    .sort();
  const fixes = {};
  for (const id of ids) {
    fixes[id] = await auditPet(id);
  }
  return `/*
 * 内置桌宠关键帧修正表。由 \`tools/audit-pet-keyframes.mjs\` 生成，勿手改；素材更新后重跑该脚本。
 * - fakeJump：跳跃行脚底不离地、人物被放大（运行时改用程序化跳跃）
 * - drop：镜头推近、人物面积超过待机 1.18 倍的关键帧（运行时从播放序列剔除）
 */
import type { PetKeyframeFixes } from './choreography.js';

export const BUILTIN_KEYFRAME_FIXES: Readonly<Record<string, PetKeyframeFixes>> = ${JSON.stringify(fixes, null, 2)};
`;
}

const raw = await render();
const text = await prettier.format(raw, {
  ...(await prettier.resolveConfig(output)),
  filepath: output,
});
if (process.argv.includes('--check')) {
  const current = fs.existsSync(output) ? fs.readFileSync(output, 'utf8') : '';
  if (current !== text) {
    console.error('内置桌宠关键帧修正表已过期：请运行 node tools/audit-pet-keyframes.mjs');
    process.exit(1);
  }
} else {
  fs.writeFileSync(output, text);
}
