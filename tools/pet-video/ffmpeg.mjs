/**
 * ffmpeg 调用层：定位二进制、读取帧、探测时长与帧率。
 *
 * 二进制优先级：环境变量 `FFMPEG` → `ffmpeg-static`（tools 的开发依赖）→ PATH 里的 `ffmpeg`。
 * `ffmpeg-static` 的二进制由它的安装脚本下载，pnpm 没执行时这里给出补救命令，不静默失败。
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';

import { CANVAS } from './metrics.mjs';

const require = createRequire(import.meta.url);

function staticBinary() {
  try {
    const found = require('ffmpeg-static');
    return typeof found === 'string' && existsSync(found) ? found : undefined;
  } catch {
    return undefined;
  }
}

function onPath() {
  const result = spawnSync('ffmpeg', ['-hide_banner', '-version'], { stdio: 'ignore' });
  return result.status === 0 ? 'ffmpeg' : undefined;
}

export function ffmpegBinary() {
  const found = process.env.FFMPEG ?? staticBinary() ?? onPath();
  if (found === undefined) {
    throw new Error(
      '找不到 ffmpeg。请运行 `node tools/node_modules/ffmpeg-static/install.js` 下载随仓的 ffmpeg，' +
        '或设置环境变量 FFMPEG 指向本机 ffmpeg。',
    );
  }
  return found;
}

/** 运行 ffmpeg，返回标准输出（二进制）；失败时把 ffmpeg 的报错原样抛出。 */
export function ffmpeg(args, options = {}) {
  const result = spawnSync(ffmpegBinary(), ['-hide_banner', '-v', 'error', ...args], {
    maxBuffer: 1024 * 1024 * 1024,
    ...options,
  });
  if (result.status !== 0) {
    throw new Error(`ffmpeg ${args.join(' ')}\n${String(result.stderr)}`);
  }
  return result.stdout;
}

/** 读取容器信息：时长（秒）、帧率、宽高、视频编码。解析 `ffmpeg -i` 的输出（不依赖 ffprobe）。 */
export function probe(file) {
  const result = spawnSync(ffmpegBinary(), ['-hide_banner', '-i', file], { encoding: 'utf8' });
  const text = result.stderr;
  const duration = /Duration: (\d+):(\d+):([\d.]+)/u.exec(text);
  const stream = /Stream #\S+.*?Video: (\w+).*?, (\d+)x(\d+)[\s,[].*?, ([\d.]+) fps/u.exec(text);
  if (duration === null || stream === null) {
    throw new Error(`读不出 ${file} 的视频信息：\n${text}`);
  }
  return {
    duration: Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]),
    codec: stream[1],
    width: Number(stream[2]),
    height: Number(stream[3]),
    fps: Number(stream[4]),
    tag: /hvc1/u.test(text) ? 'hvc1' : undefined,
  };
}

/** 解码参数：VP9 必须显式用 libvpx 才保得住 alpha（ffmpeg 自带 vp9 解码器会丢掉 alpha）。 */
function decoderFor(file) {
  return file.endsWith('.webm') ? ['-c:v', 'libvpx-vp9'] : [];
}

/** 读首帧（RGBA 原始像素）。`scale` 为假时保持原尺寸，返回 `{ rgba, width, height }`。 */
export function firstFrame(file, size) {
  const { width, height } = size ?? probe(file);
  const rgba = ffmpeg([
    ...decoderFor(file),
    '-i',
    file,
    '-frames:v',
    '1',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgba',
    '-',
  ]);
  return { rgba: new Uint8Array(rgba.buffer, rgba.byteOffset, width * height * 4), width, height };
}

/** 读末帧：从结尾前 0.5 秒开始解码，取最后一帧。 */
export function lastFrame(file, size) {
  const { width, height } = size ?? probe(file);
  const bytes = width * height * 4;
  const all = ffmpeg([
    ...decoderFor(file),
    '-sseof',
    '-0.5',
    '-i',
    file,
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgba',
    '-',
  ]);
  const start = all.length - bytes;
  return { rgba: new Uint8Array(all.buffer, all.byteOffset + start, bytes), width, height };
}

/** 按固定间隔抽帧（每秒 `perSecond` 帧），用于全程安全边检查。 */
export function sampledFrames(file, perSecond = 2) {
  const { width, height } = CANVAS;
  const all = ffmpeg([
    ...decoderFor(file),
    '-i',
    file,
    '-vf',
    `fps=${String(perSecond)}`,
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgba',
    '-',
  ]);
  const bytes = width * height * 4;
  const frames = [];
  for (let offset = 0; offset + bytes <= all.length; offset += bytes) {
    frames.push(new Uint8Array(all.buffer, all.byteOffset + offset, bytes));
  }
  return frames;
}

/** 当前平台能否编码 HEVC alpha（只有 macOS 的 VideoToolbox 支持）。 */
export function canEncodeHevcAlpha() {
  if (process.platform !== 'darwin') {
    return false;
  }
  try {
    return execFileSync(ffmpegBinary(), ['-hide_banner', '-encoders'], {
      encoding: 'utf8',
    }).includes('hevc_videotoolbox');
  } catch {
    return false;
  }
}
