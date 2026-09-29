/**
 * 桌宠视频素材验收：按片段契约（change `topos-desktop-pet-video-clips`）逐段检查。
 *
 * 用法：node tools/pet-video/check.mjs [<宠物 id> …]   不给 id 时检查全部视频宠物；有不合格即退出码 1。
 *
 * 检查项：
 * - 三件齐全：webm（VP9 alpha）、mov（HEVC hvc1）、png；640×360、24 FPS、3–10.5 秒；webm 带真实 alpha；
 * - 首帧、末帧与 idle 首帧差 ≤ 8 合格、8–12 提示、> 12 不合格；首帧、末帧脚底线 y=330±3、水平中心 x=320±12；
 * - 全程（每秒 2 帧抽样）越出 10% 安全边只作提示：脚本分不出身体与上飘的特效；
 * - pet.json 引用的片段都存在，存在的片段都被某个动作池引用。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { firstFrame, lastFrame, probe, sampledFrames } from './ffmpeg.mjs';
import {
  alphaBox,
  anchorProblems,
  CANVAS,
  frameDifference,
  hasRealAlpha,
  interiorTranslucency,
  INTERIOR_TRANSLUCENCY_LIMIT,
  JOINT_FAIL,
  JOINT_LIMIT,
  mirrorFrame,
  safetyOverflow,
} from './metrics.mjs';
import { referencedClips } from './references.mjs';
import { petVersionFieldPath } from './manifest.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const VIDEO_PETS_DIR = path.join(repoRoot, 'packages/topos-plugin-desktop-pet/assets/pets/video');
const SIZE = { width: CANVAS.width, height: CANVAS.height };

function formatProblems(file, pet) {
  const problems = [];
  const webm = `${file}.webm`;
  for (const ext of ['webm', 'mov', 'png']) {
    if (!fs.existsSync(`${file}.${ext}`)) {
      problems.push(`缺少 .${ext}`);
    }
  }
  if (!fs.existsSync(webm)) {
    return problems;
  }
  const info = probe(webm);
  if (info.codec !== 'vp9') {
    problems.push(`webm 编码是 ${info.codec}，应为 vp9`);
  }
  if (info.width !== CANVAS.width || info.height !== CANVAS.height) {
    problems.push(`尺寸 ${String(info.width)}×${String(info.height)}，应为 640×360`);
  }
  if (Math.abs(info.fps - 24) > 0.01) {
    problems.push(`帧率 ${String(info.fps)}，应为 24`);
  }
  if (info.duration < 3 || info.duration > 10.5) {
    problems.push(`时长 ${info.duration.toFixed(2)} 秒，应为 3–10 秒`);
  }
  if (fs.existsSync(`${file}.mov`)) {
    const mov = probe(`${file}.mov`);
    if (mov.codec !== 'hevc' || mov.tag !== 'hvc1') {
      problems.push('mov 应为 HEVC（hvc1）');
    }
    if (Math.abs(mov.duration - info.duration) > 0.15) {
      problems.push(
        `mov 与 webm 时长不一致（${mov.duration.toFixed(2)} / ${info.duration.toFixed(2)}）`,
      );
    }
  }
  if (pet.clips[path.basename(file)] === undefined) {
    problems.push('pet.json 的 clips 里没有登记');
  }
  return problems;
}

/**
 * 一段片段的衔接、锚点与安全边：返回 { fails, warns }。
 * 转身片段（turn 池）播完朝向翻转，末帧对照的是镜像后的标准站姿，水平中心也按镜像站姿算。
 */
function motionFindings(webm, idleFirst, turns) {
  const fails = [];
  const warns = [];
  const first = firstFrame(webm, SIZE).rgba;
  const last = lastFrame(webm, SIZE).rgba;
  if (!hasRealAlpha(first)) {
    fails.push('首帧没有真实 alpha（可能抠像失败或编码丢了透明通道）');
  }
  const mirroredIdle = mirrorFrame(idleFirst, SIZE.width, SIZE.height);
  for (const [label, frame, reference] of [
    ['首帧', first, idleFirst],
    ['末帧', last, turns ? mirroredIdle : idleFirst],
  ]) {
    const difference = frameDifference(reference, frame);
    const text = `${label}与 idle 首帧差 ${difference.toFixed(1)}（合格 ≤ ${String(JOINT_LIMIT)}）`;
    if (difference > JOINT_FAIL) {
      fails.push(`${text}：没有回到标准站姿，衔接会明显跳变`);
    } else if (difference > JOINT_LIMIT) {
      warns.push(`${text}：衔接处会有轻微跳变`);
    }
    fails.push(
      ...anchorProblems(alphaBox(frame, SIZE.width, SIZE.height)).map((one) => `${label}${one}`),
    );
  }
  let top = 0;
  let side = 0;
  for (const frame of sampledFrames(webm)) {
    const overflow = safetyOverflow(alphaBox(frame, SIZE.width, SIZE.height));
    top = Math.max(top, overflow.top);
    side = Math.max(side, overflow.side);
  }
  if (top > 0) {
    warns.push(
      `有帧越过头顶安全边最多 ${String(top)}px（上飘的特效可以忽略；若是身体会被窗口裁切）`,
    );
  }
  if (side > 0) {
    warns.push(`有帧越过左右安全边最多 ${String(side)}px`);
  }
  return { fails, warns };
}

export function checkPet(id) {
  const petDir = path.join(VIDEO_PETS_DIR, id);
  const pet = JSON.parse(fs.readFileSync(path.join(petDir, 'pet.json'), 'utf8'));
  const clipDir = path.join(petDir, 'clips');
  const ids = [
    ...new Set(fs.readdirSync(clipDir).map((file) => file.replace(/\.(webm|mov|png)$/u, ''))),
  ].sort();
  const report = new Map();
  const versionField = petVersionFieldPath(pet);
  if (versionField !== undefined) {
    report.set('pet.json', {
      fails: [`宠物包没有格式版本；请删除 ${versionField}`],
      warns: [],
    });
  }
  // 运行时按 pet.json 的 id 挂载：目录名与 id 不一致，两个目录就可能撞同一个 id、后者静默覆盖前者。
  if (pet.id !== id) {
    const previous = report.get('pet.json') ?? { fails: [], warns: [] };
    previous.fails.push(`id 是「${String(pet.id)}」，应与目录名「${id}」一致`);
    report.set('pet.json', previous);
  }
  const idleWebm = path.join(clipDir, 'idle.webm');
  if (!fs.existsSync(idleWebm)) {
    report.set('idle', { fails: ['缺少 idle 片段：它的首帧是全库的标准站姿'], warns: [] });
    return report;
  }
  const idleFirst = firstFrame(idleWebm, SIZE).rgba;
  for (const clip of ids) {
    const file = path.join(clipDir, clip);
    const found = fs.existsSync(`${file}.webm`)
      ? motionFindings(`${file}.webm`, idleFirst, (pet.animations.turn ?? []).includes(clip))
      : { fails: [], warns: [] };
    report.set(clip, { fails: [...formatProblems(file, pet), ...found.fails], warns: found.warns });
  }
  // 抠像按绿色优势取 alpha：偏绿的服饰会被抠成半透明，包围盒与衔接都查不出来，只能看人物内部。
  const holes = interiorTranslucency(idleFirst, SIZE.width, SIZE.height);
  if (holes > INTERIOR_TRANSLUCENCY_LIMIT) {
    report
      .get('idle')
      ?.warns.push(
        `人物内部有 ${(holes * 100).toFixed(2)}% 的像素半透明：服饰或配饰颜色偏绿，可能被抠出了洞，逐帧看一下`,
      );
  }
  const referenced = referencedClips(pet.animations);
  for (const clip of referenced) {
    if (!ids.includes(clip)) {
      report.set(clip, { fails: ['pet.json 引用了这个片段，但文件不存在'], warns: [] });
    }
  }
  for (const clip of ids) {
    if (!referenced.includes(clip)) {
      report.get(clip)?.warns.push('没有被任何动作池引用（不会被播放）');
    }
  }
  return report;
}

function allVideoPets() {
  if (!fs.existsSync(VIDEO_PETS_DIR)) {
    return [];
  }
  // demo-* 是本地验证管线用的演示宠物（不入库），默认不纳入门禁；显式给出 id 时照样检查。
  return fs
    .readdirSync(VIDEO_PETS_DIR)
    .filter((one) => !one.startsWith('demo-'))
    .filter((one) => fs.existsSync(path.join(VIDEO_PETS_DIR, one, 'pet.json')));
}

function main(ids) {
  const targets = ids.length > 0 ? ids : allVideoPets();
  let failed = 0;
  for (const id of targets) {
    const report = checkPet(id);
    let passed = 0;
    let broken = 0;
    for (const [clip, { fails, warns }] of report) {
      if (fails.length > 0) {
        broken += 1;
        console.log(`✗ ${id}/${clip}`);
      } else if (warns.length > 0) {
        console.log(`△ ${id}/${clip}`);
      } else {
        passed += 1;
      }
      fails.forEach((one) => console.log(`  ✗ ${one}`));
      warns.forEach((one) => console.log(`  △ ${one}`));
    }
    console.log(
      `${id}：${String(report.size)} 段，${String(passed)} 段无问题，${String(broken)} 段不合格`,
    );
    failed += broken;
  }
  if (targets.length === 0) {
    console.log('还没有视频宠物（packages/topos-plugin-desktop-pet/assets/pets/video/）。');
  }
  process.exit(failed > 0 ? 1 : 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
