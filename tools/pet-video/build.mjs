/**
 * 桌宠视频素材构建：绿幕（或已抠好的 alpha）片段 → 归一化 → VP9-alpha webm + HEVC-alpha mov + 首帧 png + pet.json。
 *
 * 用法：
 *   node tools/pet-video/build.mjs <素材目录> --id <宠物 id> [--name <名称>] [--description <简介>] [--mov-only]
 *
 * 素材目录里每个文件就是一个片段，文件名即片段 id（kebab-case）：
 *   idle.mp4 look-around.mp4 walk.mp4 dragged.mp4 click-joy.mp4 status-working.mp4 …
 * - `.mp4`：绿幕视频（以 #00FF00 生成；中途偏暗偏灰也能抠），按绿色优势自动抠像；
 * - `.mov`（ProRes 4444）/ `.webm`（VP9 alpha）：已自行抠好的透明片段，直接使用。
 *
 * 归一化：以 idle 首帧的站姿高度定全局缩放（站姿 280px），每段用自己首帧的脚底与水平中心对齐到 (320, 330)。
 * 输出：packages/topos-plugin-desktop-pet/assets/pets/video/<id>/{pet.json, clips/*}
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { canEncodeHevcAlpha, ffmpeg, firstFrame, probe } from './ffmpeg.mjs';
import { alphaBox, CANVAS, normalization } from './metrics.mjs';
import { defaultAnimations, mergePetManifest } from './manifest.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const VIDEO_PETS_DIR = path.join(
  repoRoot,
  'packages/topos-plugin-desktop-pet/assets/pets/video',
);
const CLIP_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const SOURCE_EXT = ['.mp4', '.mov', '.webm'];
/**
 * 绿幕抠像按「绿色比红、蓝高出多少」取 alpha，而不是按离 #00FF00 的距离：视频模型在动作中途常把背景漂成偏暗、
 * 偏灰的绿（实测从 (0,253,1) 漂到 (47,204,41)），固定色值加小容差会把整片背景留下来。
 * 绿色优势 ≤ KEY_SOLID 视为人物、≥ KEY_CLEAR 视为背景，中间线性过渡给发丝边缘；随后去掉边缘的绿色溢色。
 */
const KEY_SOLID = 30;
const KEY_CLEAR = 130;
const GREEN_LEAD = 'g(X,Y)-max(r(X,Y),b(X,Y))';
const CHROMA =
  `format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':` +
  `a='255-clip((${GREEN_LEAD}-${String(KEY_SOLID)})*255/${String(KEY_CLEAR - KEY_SOLID)},0,255)',` +
  'despill=type=green:mix=0.6';

function parseArgs(argv) {
  const [source, ...rest] = argv;
  const options = { source, movOnly: false };
  for (let i = 0; i < rest.length; i += 1) {
    const flag = rest[i];
    if (flag === '--mov-only') {
      options.movOnly = true;
    } else if (['--id', '--name', '--description'].includes(flag)) {
      options[flag.slice(2)] = rest[i + 1];
      i += 1;
    } else {
      throw new Error(`不认识的参数：${flag}`);
    }
  }
  if (!options.source || !options.id) {
    throw new Error(
      '用法：node tools/pet-video/build.mjs <素材目录> --id <宠物 id> [--name <名称>]',
    );
  }
  if (!CLIP_ID.test(options.id)) {
    throw new Error(`宠物 id 必须是 kebab-case：${options.id}`);
  }
  return options;
}

/** 素材目录里的片段：id → 源文件。同一 id 有多个文件时，已抠好的 alpha 片段优先于绿幕。 */
export function sourceClips(dir) {
  const clips = new Map();
  for (const file of fs.readdirSync(dir).sort()) {
    const ext = path.extname(file).toLowerCase();
    if (!SOURCE_EXT.includes(ext)) {
      continue;
    }
    const id = path.basename(file, path.extname(file));
    if (!CLIP_ID.test(id)) {
      throw new Error(`片段文件名必须是 kebab-case 英文 id：${file}`);
    }
    const previous = clips.get(id);
    if (previous === undefined || path.extname(previous) === '.mp4') {
      clips.set(id, path.join(dir, file));
    }
  }
  if (!clips.has('idle')) {
    throw new Error('素材目录里必须有 idle 片段：它的首帧是全库的标准站姿。');
  }
  return clips;
}

/**
 * 各段生成时分辨率可能不同（有的 1280×720、有的 1920×1080），全局缩放只在同一分辨率下才有意义：
 * 中间文件一律缩放到 1280×720 的工作分辨率（素材约定为 16:9 同构图）。
 */
const WORK_SIZE = '1280:720';

/** 抠像到 ProRes 4444 中间文件（保留 alpha，无损近似），统一 24 FPS 与工作分辨率。 */
function keyed(source, work) {
  const out = path.join(work, `${path.basename(source, path.extname(source))}.mov`);
  const green = path.extname(source).toLowerCase() === '.mp4';
  const decoder = source.endsWith('.webm') ? ['-c:v', 'libvpx-vp9'] : [];
  ffmpeg([
    '-y',
    ...decoder,
    '-i',
    source,
    '-vf',
    `${green ? `${CHROMA},` : ''}fps=24,scale=${WORK_SIZE}:flags=lanczos,format=yuva444p10le`,
    '-an',
    '-c:v',
    'prores_ks',
    '-profile:v',
    '4444',
    out,
  ]);
  return out;
}

/** 缩放并摆到 640×360 透明画布上的滤镜链。 */
function placeFilter(plan) {
  const { width, height } = CANVAS;
  return (
    `[0:v]format=rgba,scale=iw*${plan.scale.toFixed(6)}:-1:flags=lanczos[fg];` +
    `color=c=black@0.0:s=${String(width)}x${String(height)}:r=24,format=rgba[bg];` +
    `[bg][fg]overlay=${String(plan.x)}:${String(plan.y)}:shortest=1,format=rgba`
  );
}

function encode(input, plan, out, movOnly) {
  const filter = placeFilter(plan);
  if (!movOnly) {
    ffmpeg([
      '-y',
      '-i',
      input,
      '-filter_complex',
      filter,
      '-an',
      '-c:v',
      'libvpx-vp9',
      '-pix_fmt',
      'yuva420p',
      '-b:v',
      '0',
      '-crf',
      '30',
      '-row-mt',
      '1',
      '-auto-alt-ref',
      '0',
      `${out}.webm`,
    ]);
    ffmpeg(['-y', '-i', input, '-filter_complex', filter, '-frames:v', '1', `${out}.png`]);
  }
  if (canEncodeHevcAlpha()) {
    ffmpeg([
      '-y',
      '-i',
      input,
      '-filter_complex',
      filter,
      '-an',
      '-pix_fmt',
      'bgra',
      '-c:v',
      'hevc_videotoolbox',
      '-alpha_quality',
      '0.9',
      '-q:v',
      '65',
      '-tag:v',
      'hvc1',
      `${out}.mov`,
    ]);
  }
}

export function build(options) {
  const clips = sourceClips(options.source);
  const petDir = path.join(VIDEO_PETS_DIR, options.id);
  const clipDir = path.join(petDir, 'clips');
  fs.mkdirSync(clipDir, { recursive: true });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-pet-video-'));
  try {
    const intermediates = new Map([...clips].map(([id, file]) => [id, keyed(file, work)]));
    const idleFirst = firstFrame(intermediates.get('idle'));
    const reference = alphaBox(idleFirst.rgba, idleFirst.width, idleFirst.height);
    if (reference === null) {
      throw new Error(
        'idle 首帧抠像后是空的：检查背景是否为绿幕，以及人物是否被绿色背景完全覆盖。',
      );
    }
    const durations = {};
    for (const [id, input] of intermediates) {
      const first = firstFrame(input);
      const box = alphaBox(first.rgba, first.width, first.height);
      if (box === null) {
        throw new Error(`${id} 首帧抠像后是空的。`);
      }
      encode(input, normalization(reference, box), path.join(clipDir, id), options.movOnly);
      durations[id] = Number(probe(input).duration.toFixed(2));
      console.log(`✓ ${id}（${String(durations[id])} 秒）`);
    }
    const manifestFile = path.join(petDir, 'pet.json');
    const existing = fs.existsSync(manifestFile)
      ? JSON.parse(fs.readFileSync(manifestFile, 'utf8'))
      : undefined;
    const manifest = mergePetManifest(existing, {
      id: options.id,
      name: options.name ?? existing?.name ?? options.id,
      description: options.description ?? existing?.description ?? '',
      durations,
      animations: defaultAnimations(Object.keys(durations)),
    });
    fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
    if (!canEncodeHevcAlpha()) {
      console.warn('当前平台不能编码 HEVC alpha：mov 需要在 macOS 上运行 --mov-only 补齐。');
    }
    console.log(
      `已写入 ${path.relative(repoRoot, petDir)}。接着运行 pnpm pet:video check ${options.id}`,
    );
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  build(parseArgs(process.argv.slice(2)));
}
