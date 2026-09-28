/**
 * 桌宠视频素材的帧度量：纯函数，输入是 RGBA 原始像素，便于逐分支测试。
 *
 * 门槛取自 dsh-pet 素材实测（change `topos-desktop-pet-video-clips`）：参考素材的衔接帧与待机首帧差 3.6–6.8，
 * 所以衔接门槛定为 8。
 */

/** 画布与站姿锚点：与运行时 `canvas` 一致。 */
export const CANVAS = Object.freeze({ width: 640, height: 360, feetY: 330, centerX: 320 });
/** 首尾帧与 `idle` 首帧的平均差（0–255 标尺）：≤ 8 合格，8–12 提示（轻微可见的跳变），> 12 不合格。 */
export const JOINT_LIMIT = 8;
export const JOINT_FAIL = 12;
/** 脚底线与水平中心的容差（px）。 */
export const FEET_TOLERANCE = 3;
export const CENTER_TOLERANCE = 12;
/** 安全边：任一帧的不透明包围盒必须在画面内缩 10% 的矩形里（脚底方向不限）。 */
export const SAFE_MARGIN = 0.1;
/** 归一化后标准站姿的高度（px）：与 dsh-pet 原始构图一致（头顶 y≈63、脚底 y=330），头顶留出特效空间。 */
export const STANDING_HEIGHT = 267;
/** 视为不透明的 alpha 阈值。 */
export const ALPHA_THRESHOLD = 40;

/**
 * 人物内部半透明像素的占比上限：超过就提示「身上可能被抠出了洞」。
 * 校准：麻衣学姐 idle 首帧 1.17%，全是头发缝隙、两腿之间这些本该透出背景的窄缝；dsh-pet 参考 0%。
 * 大片偏绿的衣物被抠透会远超 5%；绿色眼睛这类小面积配饰低于门槛，只能靠总览图人工看。
 */
export const INTERIOR_TRANSLUCENCY_LIMIT = 0.05;
const VISIBLE_ALPHA = 16;
const SOLID_ALPHA = 230;
const EDGE_RADIUS = 2;

function surroundedByVisible(rgba, width, height, x, y) {
  for (let dy = -EDGE_RADIUS; dy <= EDGE_RADIUS; dy += 1) {
    for (let dx = -EDGE_RADIUS; dx <= EDGE_RADIUS; dx += 1) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
        return false;
      }
      if ((rgba[(ny * width + nx) * 4 + 3] ?? 0) < VISIBLE_ALPHA) {
        return false;
      }
    }
  }
  return true;
}

/**
 * 人物内部的半透明像素占全部可见像素的比例。周围 2px 内有透明像素的算边缘（发丝、抗锯齿），不计入；
 * 四周都可见、自己却半透明的，是偏绿的服饰被按绿色优势抠透了。
 */
export function interiorTranslucency(rgba, width, height) {
  let visible = 0;
  let holes = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const alpha = rgba[(y * width + x) * 4 + 3] ?? 0;
      if (alpha < VISIBLE_ALPHA) {
        continue;
      }
      visible += 1;
      if (alpha < SOLID_ALPHA && surroundedByVisible(rgba, width, height, x, y)) {
        holes += 1;
      }
    }
  }
  return visible === 0 ? 0 : holes / visible;
}

/** 不透明像素的包围盒；整帧透明返回 `null`。 */
export function alphaBox(rgba, width, height, threshold = ALPHA_THRESHOLD) {
  let left = width;
  let right = -1;
  let top = height;
  let bottom = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      if (rgba[row + x * 4 + 3] > threshold) {
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
  }
  return right < 0 ? null : { left, right, top, bottom };
}

/** 透明与不透明像素是否同时存在（alpha 通道真实有效）。 */
export function hasRealAlpha(rgba) {
  let opaque = false;
  let clear = false;
  for (let i = 3; i < rgba.length && !(opaque && clear); i += 4) {
    if (rgba[i] > 200) {
      opaque = true;
    } else if (rgba[i] < 30) {
      clear = true;
    }
  }
  return opaque && clear;
}

/**
 * 两帧的平均绝对差（RGBA 四通道平均，0–255）。先按 alpha 预乘：透明像素的 RGB 是编码噪声，不能算进差异。
 */
export function frameDifference(a, b) {
  if (a.length !== b.length) {
    throw new Error('两帧尺寸不同，无法比较');
  }
  let sum = 0;
  for (let i = 0; i < a.length; i += 4) {
    const alphaA = a[i + 3] / 255;
    const alphaB = b[i + 3] / 255;
    for (let c = 0; c < 3; c += 1) {
      sum += Math.abs(a[i + c] * alphaA - b[i + c] * alphaB);
    }
    sum += Math.abs(a[i + 3] - b[i + 3]);
  }
  return sum / a.length;
}

/**
 * 归一化参数：用 `idle` 首帧的站姿高度定全局缩放，再用每段自己首帧的脚底与水平中心对齐到画布锚点。
 * 各段生成时镜头可能有轻微差异，所以平移按段算；缩放全局统一，保证全库人物一样大。
 */
export function normalization(reference, clipFirst, standingHeight = STANDING_HEIGHT) {
  const height = reference.bottom - reference.top + 1;
  if (height <= 0) {
    throw new Error('待机首帧里没有人物');
  }
  const scale = standingHeight / height;
  const centerX = (clipFirst.left + clipFirst.right + 1) / 2;
  return {
    scale,
    x: Math.round(CANVAS.centerX - centerX * scale),
    y: Math.round(CANVAS.feetY - (clipFirst.bottom + 1) * scale),
  };
}

/**
 * 站姿锚点检查：脚底线与水平中心是否在容差内。给了参照站姿（`expected`）时，水平中心按参照站姿算：
 * 站姿本身不对称，镜像后中心会偏开几像素，那不是漂移。
 */
export function anchorProblems(box, expected = null) {
  if (box === null) {
    return ['整帧透明'];
  }
  const problems = [];
  const feet = box.bottom + 1;
  const center = (box.left + box.right + 1) / 2;
  const target = expected === null ? CANVAS.centerX : (expected.left + expected.right + 1) / 2;
  if (Math.abs(feet - CANVAS.feetY) > FEET_TOLERANCE) {
    problems.push(
      `脚底线在 y=${String(feet)}，应为 ${String(CANVAS.feetY)}±${String(FEET_TOLERANCE)}`,
    );
  }
  if (Math.abs(center - target) > CENTER_TOLERANCE) {
    problems.push(
      `水平中心在 x=${center.toFixed(0)}，应为 ${target.toFixed(0)}±${String(CENTER_TOLERANCE)}`,
    );
  }
  return problems;
}

/**
 * 安全边：头顶与左右越过内缩 10% 矩形的像素数。只能看不透明像素、分不出身体与特效（上飘的气泡本来就会出画），
 * 所以由调用方当作提示汇总，不作为硬失败。
 */
export function safetyOverflow(box) {
  if (box === null) {
    return { top: 0, side: 0 };
  }
  const minX = CANVAS.width * SAFE_MARGIN;
  const maxX = CANVAS.width * (1 - SAFE_MARGIN);
  const minY = CANVAS.height * SAFE_MARGIN;
  return {
    top: Math.max(0, Math.round(minY - box.top)),
    side: Math.max(0, Math.round(minX - box.left), Math.round(box.right - maxX)),
  };
}

/** 水平镜像一帧：转身片段播完朝向翻转，它的末帧要对上的是镜像后的标准站姿。 */
export function mirrorFrame(rgba, width, height) {
  const out = new Uint8Array(rgba.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const from = (y * width + x) * 4;
      const to = (y * width + (width - 1 - x)) * 4;
      out[to] = rgba[from];
      out[to + 1] = rgba[from + 1];
      out[to + 2] = rgba[from + 2];
      out[to + 3] = rgba[from + 3];
    }
  }
  return out;
}
