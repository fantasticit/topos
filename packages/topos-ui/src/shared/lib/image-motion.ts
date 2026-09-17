/**
 * 放大那一程的几何：**由被点的那一格原位长到中心**（FLIP）。
 *
 * 拆成纯函数，是因为它是这一程里**唯一算得出对错**的部分：jsdom 没有布局，组件用例
 * 里每个矩形都是 0×0，把这段算式留在组件里等于没有任何一处守着它。放这里之后，
 * 「起点算错了」会被用例直接逮住，而组件那一层只负责把它挂上去。
 *
 * 变换以**左上角为基准点**（`transform-origin: top left`），因此位移就是两个左上角
 * 的差、缩放就是两条边的比——不需要再补一次中心点的修正。
 */
export interface MotionRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/**
 * 从 `origin` 长到 `target` 的起始变换。
 *
 * **量不出来就答 `undefined`**，由调用方直接落到终态：没有起点的动画不是"从 0 开始"，
 * 那会让图从屏幕左上角飞出来。目标尺寸为 0 同理（还没排版、或跑在没有布局的环境里）。
 */
export function flipTransformOf(
  origin: MotionRect | undefined,
  target: MotionRect,
): string | undefined {
  if (origin === undefined || target.width <= 0 || target.height <= 0) {
    return undefined;
  }
  if (origin.width <= 0 || origin.height <= 0) {
    return undefined;
  }
  const dx = origin.left - target.left;
  const dy = origin.top - target.top;
  const sx = origin.width / target.width;
  const sy = origin.height / target.height;
  return `translate(${String(dx)}px, ${String(dy)}px) scale(${String(sx)}, ${String(sy)})`;
}
