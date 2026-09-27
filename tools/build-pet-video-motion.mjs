import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import sharp from 'sharp';

const CELL_WIDTH = 192;
const CELL_HEIGHT = 208;
const OUTPUT_WIDTH = CELL_WIDTH * 2;
const OUTPUT_HEIGHT = CELL_HEIGHT * 2;
const MEDIA_FPS = 12;
const RUNTIME_PLAYBACK_RATE = 0.25;
const FRAME_COUNTS = [6, 8, 8, 4, 5, 8, 6, 6, 6];
const FFMPEG = process.env.TOPOS_PET_FFMPEG ?? 'ffmpeg';
const root = path.resolve(import.meta.dirname, '..');
const pets = path.join(root, 'packages/topos-app/src/assets/pets');
const output = path.join(pets, 'video');

function forward(count) {
  return Array.from({ length: count }, (_value, index) => index);
}

function pingPong(count) {
  return [
    ...forward(count),
    ...Array.from({ length: count - 2 }, (_value, index) => count - 2 - index),
  ];
}

const FRAME_SEQUENCES = FRAME_COUNTS.map((count, row) =>
  row === 1 || row === 2 ? forward(count) : pingPong(count),
);

function petIds() {
  return fs
    .readdirSync(pets, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.webp'))
    .map((entry) => entry.name.slice(0, -'.webp'.length))
    .sort();
}

async function atlasFor(id) {
  const hd = path.join(pets, 'hd', `${id}.webp`);
  const source = fs.existsSync(hd) ? hd : path.join(pets, `${id}.webp`);
  const metadata = await sharp(source).metadata();
  if (metadata.width === undefined || metadata.height === undefined) {
    throw new Error(`无法读取桌宠图集尺寸：${source}`);
  }
  if (metadata.width % 8 !== 0 || metadata.height % 11 !== 0) {
    throw new Error(`桌宠图集不是 8×11 网格：${source}`);
  }
  return {
    path: source,
    source: fs.existsSync(hd) ? 'hd' : 'standard-upscaled',
    cellWidth: metadata.width / 8,
    cellHeight: metadata.height / 11,
  };
}

async function writeFrames(atlas, row, sequence, temporary) {
  for (let index = 0; index < sequence.length; index += 1) {
    const frame = sequence[index];
    const png = await sharp(atlas.path)
      .extract({
        left: frame * atlas.cellWidth,
        top: row * atlas.cellHeight,
        width: atlas.cellWidth,
        height: atlas.cellHeight,
      })
      .resize(OUTPUT_WIDTH, OUTPUT_HEIGHT, { fit: 'fill', kernel: sharp.kernel.lanczos3 })
      .png()
      .toBuffer();
    fs.writeFileSync(path.join(temporary, `frame-${String(index).padStart(3, '0')}.png`), png);
  }
}

async function encodeVideo(temporary, frameCount, video) {
  const frames = Array.from({ length: frameCount }, (_value, index) =>
    fs.readFileSync(path.join(temporary, `frame-${String(index).padStart(3, '0')}.png`)),
  );
  await new Promise((resolve, reject) => {
    const process = spawn(FFMPEG, [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'image2pipe',
      '-framerate',
      String(MEDIA_FPS),
      '-vcodec',
      'png',
      '-i',
      'pipe:0',
      '-an',
      '-c:v',
      'libvpx-vp9',
      '-pix_fmt',
      'yuva420p',
      '-auto-alt-ref',
      '0',
      '-crf',
      '18',
      '-b:v',
      '0',
      video,
    ]);
    let stderr = '';
    process.stderr.setEncoding('utf8');
    process.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    process.stdin.on('error', () => {
      // ffmpeg 在参数或解码失败时会先关闭 stdin；最终以 close 的 stderr 作为根因。
    });
    process.on('error', reject);
    process.on('close', (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`ffmpeg 编码失败（${String(code)}）：${stderr.trim()}`));
    });
    process.stdin.end(Buffer.concat(frames));
  });
}

async function buildAction(id, row, atlas) {
  const destination = path.join(output, id);
  const video = path.join(destination, `row-${String(row)}.webm`);
  const poster = path.join(destination, `poster-${String(row)}.webp`);
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), `topos-${id}-${String(row)}-`));
  const sequence = FRAME_SEQUENCES[row];
  try {
    fs.mkdirSync(destination, { recursive: true });
    await writeFrames(atlas, row, sequence, temporary);
    const firstFrame = path.join(temporary, 'frame-000.png');
    if (!fs.existsSync(firstFrame)) {
      throw new Error(`动作时间线没有首帧：${id}/row-${String(row)}`);
    }
    await sharp(firstFrame).webp({ quality: 94 }).toFile(poster);
    await encodeVideo(temporary, sequence.length, video);
    return {
      row,
      independentPoses: FRAME_COUNTS[row],
      sequence,
      mediaDurationSeconds: sequence.length / MEDIA_FPS,
      playbackDurationSeconds: sequence.length / MEDIA_FPS / RUNTIME_PLAYBACK_RATE,
    };
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

async function runPool(jobs, concurrency) {
  let cursor = 0;
  async function worker() {
    while (cursor < jobs.length) {
      const job = jobs[cursor];
      cursor += 1;
      await job();
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
}

const ids = petIds();
const atlases = new Map(await Promise.all(ids.map(async (id) => [id, await atlasFor(id)])));
const results = new Map(ids.map((id) => [id, []]));
const jobs = ids.flatMap((id) =>
  FRAME_COUNTS.map((_count, row) => async () => {
    const atlas = atlases.get(id);
    if (atlas === undefined) {
      throw new Error(`缺少桌宠图集：${id}`);
    }
    results.get(id)?.push(await buildAction(id, row, atlas));
  }),
);
await runPool(jobs, 2);
const manifest = {
  schemaVersion: 1,
  canvas: { width: OUTPUT_WIDTH, height: OUTPUT_HEIGHT },
  mediaFps: MEDIA_FPS,
  playbackRate: RUNTIME_PLAYBACK_RATE,
  interpolation: 'none',
  pets: ids.map((id) => ({
    id,
    source: atlases.get(id)?.source,
    actions: results.get(id)?.sort((left, right) => left.row - right.row),
  })),
};
fs.writeFileSync(
  path.join(output, 'video-motion-manifest.json'),
  `${JSON.stringify(manifest, null, 2)}\n`,
);
console.log(`已生成 ${String(jobs.length)} 个 2× Retina 无混帧透明视频动作。`);
