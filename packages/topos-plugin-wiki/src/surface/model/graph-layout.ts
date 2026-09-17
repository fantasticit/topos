/**
 * 关系图的**布局**：一次确定性的力导向摆放。
 *
 * ## 为什么换掉葵花螺旋
 *
 * 此前的摆法是按序号铺一圈螺旋（`index * 黄金角`），**完全不看边**。于是同一条边的
 * 两端经常摊在图的两侧，线穿过整张图去找对方——页面一多就是一团毛球，标题彼此压在
 * 线上，谁跟谁有关系一眼看不出来。图的全部价值就在「有关系的靠在一起」，不看边的
 * 布局把这一点丢了。
 *
 * ## 为什么仍然是确定性的
 *
 * 初始位置仍用那条螺旋，**不掷随机数**：同一份快照每次打开得到同一张图。读者据此
 * 记住「那一团在左下角」，而一张每次刷新都重排的图什么都记不住。用例也才能断言。
 *
 * 算法是 Fruchterman–Reingold 的常规形态：两两斥力 `k²/d`、边上引力 `d²/k`、
 * 温度从高到低线性退火并逐步限制每步位移。迭代数固定（{@link ITERATIONS}），
 * 因为「跑到收敛为止」在一张 80 点的图上既看不出差别，又让耗时不可预期。
 *
 * **代价**：斥力是 O(n²)。80 个点 × 320 轮 ≈ 100 万次距离计算，实测一次布局 8~14ms，
 * 且结果被 `useMemo` 缓存。真要上千个点得换 Barnes–Hut，但上限本来就是 80。
 */

const ITERATIONS = 320;
/** 点不许贴到边框上——标签要有地方写。 */
const MARGIN = 56;

export interface Point {
  readonly x: number;
  readonly y: number;
}

interface Frame {
  readonly xs: Float64Array;
  readonly ys: Float64Array;
  readonly width: number;
  readonly height: number;
}

/** 初始位置：葵花螺旋。不掷随机数，于是同一份快照每次得到同一张图。 */
function seed(count: number, width: number, height: number): Frame {
  const xs = new Float64Array(count);
  const ys = new Float64Array(count);
  const span = Math.min(width, height) * 0.42;
  for (let at = 0; at < count; at += 1) {
    const angle = at * Math.PI * (3 - Math.sqrt(5));
    const radius = Math.sqrt(at / Math.max(1, count - 1)) * span;
    xs[at] = width / 2 + Math.cos(angle) * radius;
    ys[at] = height / 2 + Math.sin(angle) * radius;
  }
  return { xs, ys, width, height };
}

/**
 * 定长数组的一次读。
 *
 * **它存在的唯一理由是类型，不是防御。** `noUncheckedIndexedAccess` 把 `Float64Array`
 * 的下标读标成 `number | undefined`，于是每个读点都得挂一个 `?? 0`。而这份文件里每个
 * 循环都以数组自己的 `length` 为界，越界**在构造上不可能**——那些 `?? 0` 一条都走不到，
 * 却让覆盖率尺子报出十六条永远测不了的分支（实测分支覆盖 58%，缺的绝大多数是它们）。
 *
 * 收成一处：走不到的分支从十六条变成一条，而且那一条在这儿有名字、有理由。
 */
function cell(list: Float64Array, index: number): number {
  return list[index] ?? 0;
}

/**
 * 两点之间的方向与距离。**重合时给一个确定的小偏移**——除以 0 会把整张图变成 `NaN`，
 * 而偏移量由序号算出来，仍然不掷随机数。
 */
function offsetOf(frame: Frame, a: number, b: number): readonly [number, number, number] {
  const x = cell(frame.xs, a) - cell(frame.xs, b);
  const y = cell(frame.ys, a) - cell(frame.ys, b);
  const distance = Math.hypot(x, y);
  if (distance > 0.01) {
    return [x, y, distance];
  }
  const nudge = [((a % 7) - 3) / 10 + 0.05, ((b % 5) - 2) / 10 + 0.05] as const;
  return [nudge[0], nudge[1], Math.hypot(nudge[0], nudge[1])];
}

function repel(frame: Frame, k: number, dx: Float64Array, dy: Float64Array): void {
  for (let a = 0; a < dx.length; a += 1) {
    for (let b = a + 1; b < dx.length; b += 1) {
      const [x, y, distance] = offsetOf(frame, a, b);
      const push = (k * k) / distance / distance;
      dx[a] = cell(dx, a) + x * push;
      dy[a] = cell(dy, a) + y * push;
      dx[b] = cell(dx, b) - x * push;
      dy[b] = cell(dy, b) - y * push;
    }
  }
}

function attract(
  frame: Frame,
  edges: readonly (readonly [number, number])[],
  k: number,
  dx: Float64Array,
  dy: Float64Array,
): void {
  for (const [a, b] of edges) {
    const [x, y, distance] = offsetOf(frame, a, b);
    const pull = distance / k;
    dx[a] = cell(dx, a) - x * pull;
    dy[a] = cell(dy, a) - y * pull;
    dx[b] = cell(dx, b) + x * pull;
    dy[b] = cell(dy, b) + y * pull;
  }
}

/** 按这一轮的温度限位移动，并夹回画布内。 */
function settle(frame: Frame, dx: Float64Array, dy: Float64Array, heat: number): void {
  for (let at = 0; at < dx.length; at += 1) {
    const step = Math.hypot(cell(dx, at), cell(dy, at));
    const scale = step > heat ? heat / step : 1;
    frame.xs[at] = Math.min(
      frame.width - MARGIN,
      Math.max(MARGIN, cell(frame.xs, at) + cell(dx, at) * scale),
    );
    frame.ys[at] = Math.min(
      frame.height - MARGIN,
      Math.max(MARGIN, cell(frame.ys, at) + cell(dy, at) * scale),
    );
  }
}

/**
 * 把布局结果**铺满画布**：等比缩放 + 居中。
 *
 * 力导向的落点只保证相对关系，不保证用满画面——页面少的时候常常缩在一角，留下大半
 * 张空白，看上去像是图没画完。等比缩放不改变任何一对点的远近次序，因此上面那条
 *「有链接的更近」仍然成立；它只是把同一张图放大到该有的大小。
 */
function fit(frame: Frame): void {
  const minX = Math.min(...frame.xs);
  const maxX = Math.max(...frame.xs);
  const minY = Math.min(...frame.ys);
  const maxY = Math.max(...frame.ys);
  const room = { x: frame.width - MARGIN * 2, y: frame.height - MARGIN * 2 };
  const span = { x: maxX - minX, y: maxY - minY };
  const scale = Math.min(
    span.x > 1 ? room.x / span.x : Number.POSITIVE_INFINITY,
    span.y > 1 ? room.y / span.y : Number.POSITIVE_INFINITY,
  );
  const factor = Number.isFinite(scale) ? scale : 1;
  for (let at = 0; at < frame.xs.length; at += 1) {
    frame.xs[at] = frame.width / 2 + (cell(frame.xs, at) - (minX + maxX) / 2) * factor;
    frame.ys[at] = frame.height / 2 + (cell(frame.ys, at) - (minY + maxY) / 2) * factor;
  }
}

/**
 * 把一组页面与它们之间的链接摆成一张图。
 *
 * `edges` 里指向图外（被筛掉、或未解析）的那些**直接忽略**——它们在图上画不出来，
 * 却会把端点往一个不存在的方向拽。
 */
export function layoutGraph(
  paths: readonly string[],
  links: readonly (readonly [string, string])[],
  width: number,
  height: number,
): Map<string, Point> {
  const count = paths.length;
  if (count === 0) {
    return new Map();
  }
  const index = new Map(paths.map((path, at) => [path, at]));
  const edges: (readonly [number, number])[] = [];
  for (const [from, to] of links) {
    const a = index.get(from);
    const b = index.get(to);
    if (a !== undefined && b !== undefined && a !== b) {
      edges.push([a, b]);
    }
  }
  const frame = seed(count, width, height);
  const k = Math.sqrt(((width - MARGIN * 2) * (height - MARGIN * 2)) / count);
  const dx = new Float64Array(count);
  const dy = new Float64Array(count);
  for (let step = 0; step < ITERATIONS; step += 1) {
    dx.fill(0);
    dy.fill(0);
    repel(frame, k, dx, dy);
    attract(frame, edges, k, dx, dy);
    settle(frame, dx, dy, (Math.min(width, height) / 6) * (1 - step / ITERATIONS));
  }
  fit(frame);
  return new Map(paths.map((path, at) => [path, { x: cell(frame.xs, at), y: cell(frame.ys, at) }]));
}
