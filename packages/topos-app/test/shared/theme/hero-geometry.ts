/**
 * **一个够用的 `background-position` 求值器**，服务 `hero-composition.test.ts`。
 *
 * 壁纸构图那条裁决的验收口径是几何的——「焦点落在侧栏之外」「宽窗口下两版水平读数
 * 逐位相同」——而判据写在 `tokens.css` 的一条 `calc()` 里。只断言那条声明的**字面**
 * 挡不住真正要防的东西：把 `1 - var(--hero-focus-x)` 写成 `var(--hero-focus-x)`
 * 仍然是一条形状正确的 calc，屏幕上却整个反了。所以用例把那条声明**从样式表里读出来
 * 再算一遍**，断言算出来的落点。
 *
 * 这一层守的是**层叠算完之后那条式子算出来的数**，不是渲染。本包跑在 jsdom 上，
 * 而 jsdom 既不解 `calc()` 也不做 `background-size: cover` 的排布；要证明"浏览器里
 * 就是这样"只能起真浏览器。同一条坦白见 `test/css-cascade.ts` 开头。
 *
 * 公式照 CSS 背景规范：
 *
 *  - `cover` 的缩放是 `max(盒宽/图宽, 盒高/图高)`；
 *  - `background-position` 的**百分比是对齐语义**——偏移 = (盒长 − 图长) × p；
 *  - 百分比之外再加一个长度，则在此之上平移（`safeArea` 用的就是这一手）。
 *
 * 与 S1 初稿 `assets/hero-composition.html` 里那个 `geometry()` 是同一份算法，
 * 因此用例里那几个读数与图上印的逐位可对。
 */

/** 一条位置分量：百分之几，外加多少像素。两者可以同时出现。 */
export interface PositionAxis {
  readonly percent: number;
  readonly px: number;
}

/** 求值中间态：标量、百分点、像素三者的线性组合。 */
interface Linear {
  readonly n: number;
  readonly p: number;
  readonly l: number;
}

const ZERO: Linear = { n: 0, p: 0, l: 0 };

function scalarOf(value: Linear): number | undefined {
  return value.p === 0 && value.l === 0 ? value.n : undefined;
}

function add(left: Linear, right: Linear, sign: number): Linear {
  return {
    n: left.n + sign * right.n,
    p: left.p + sign * right.p,
    l: left.l + sign * right.l,
  };
}

function scale(value: Linear, factor: number): Linear {
  return { n: value.n * factor, p: value.p * factor, l: value.l * factor };
}

function multiply(left: Linear, right: Linear): Linear {
  const leftScalar = scalarOf(left);
  if (leftScalar !== undefined) {
    return scale(right, leftScalar);
  }
  const rightScalar = scalarOf(right);
  if (rightScalar === undefined) {
    throw new Error('两个带单位的量相乘：这不是一条合法的 calc');
  }
  return scale(left, rightScalar);
}

function literalOf(token: string): Linear {
  if (token.endsWith('%')) {
    return { ...ZERO, p: Number(token.slice(0, -1)) };
  }
  if (token.endsWith('px')) {
    return { ...ZERO, l: Number(token.slice(0, -2)) };
  }
  return { ...ZERO, n: Number(token) };
}

/**
 * **数字里的指数部分必须跟着数字一起切下来。**
 *
 * 不认它的话，`5e-7` 会被切成 `5` `-` `7`——一条形状完好的减法，于是这个求值器抛
 * 「位置里剩了一个无单位的数」，读起来像是 CSS 不收科学计数法。CSS 收：`<number>`
 * 的文法本来就含可选的指数部分，实测 Chromium 与 WebKit 两个引擎，
 * `calc(5e-7 * 100%)` 与 `calc(0.0000005 * 100%)` 的计算值逐位相同。
 *
 * 这条路径不是假想的：`appearance.ts` 用 `String(...)` 写 `--hero-focus-x`，而 `String`
 * 对绝对值小于 `1e-6` 的数就吐科学计数法。预言机认不出的后果不是漏报，是**倒过来
 * 报一个不存在的产品缺陷**。
 */
function tokenize(text: string): readonly string[] {
  return text.match(/calc|[0-9]*\.?[0-9]+(?:[eE][+-]?[0-9]+)?(?:%|px)?|[+\-*/()]/gu) ?? [];
}

class Reader {
  private at = 0;

  constructor(private readonly tokens: readonly string[]) {}

  expression(): Linear {
    let value = this.term();
    for (;;) {
      const token = this.tokens[this.at];
      if (token !== '+' && token !== '-') {
        return value;
      }
      this.at += 1;
      value = add(value, this.term(), token === '+' ? 1 : -1);
    }
  }

  private term(): Linear {
    let value = this.factor();
    for (;;) {
      const token = this.tokens[this.at];
      if (token !== '*' && token !== '/') {
        return value;
      }
      this.at += 1;
      const right = this.factor();
      if (token === '*') {
        value = multiply(value, right);
        continue;
      }
      const divisor = scalarOf(right);
      if (divisor === undefined) {
        throw new Error('除数带单位：这不是一条合法的 calc');
      }
      value = scale(value, 1 / divisor);
    }
  }

  private factor(): Linear {
    const token = this.tokens[this.at];
    if (token === undefined) {
      throw new Error('式子在这里断了');
    }
    this.at += 1;
    if (token === 'calc' || token === '(') {
      if (token === 'calc') {
        this.at += 1;
      }
      const inner = this.expression();
      this.at += 1;
      return inner;
    }
    return literalOf(token);
  }
}

/** 把 `var(--x)` 换成给定的值。样式表里那两条声明的变量全由根节点内联样式给。 */
function substitute(text: string, vars: Readonly<Record<string, string>>): string {
  return text.replace(/var\(\s*(--[\w-]+)\s*\)/gu, (_whole, name: string) => {
    const value = vars[name];
    if (value === undefined) {
      throw new Error(`样式表引用了 ${name}，而用例没有给这一格的值`);
    }
    return value;
  });
}

/** 按顶层空白把一条两值的 `background-position` 拆成横、纵两轴。 */
function splitAxes(value: string): readonly [string, string] {
  const parts: string[] = [];
  let depth = 0;
  let head = 0;
  for (let at = 0; at < value.length; at += 1) {
    const char = value[at];
    if (char === '(') {
      depth += 1;
    } else if (char === ')') {
      depth -= 1;
    } else if (depth === 0 && /\s/u.test(char as string)) {
      if (at > head) {
        parts.push(value.slice(head, at));
      }
      head = at + 1;
    }
  }
  if (head < value.length) {
    parts.push(value.slice(head));
  }
  /*
   * 只给一个值时，另一轴按规范是 `center`——今天那条写死的 `background-position: center`
   * 走的正是这一条。
   */
  if (parts.length === 1) {
    return [parts[0] as string, 'center'];
  }
  if (parts.length !== 2) {
    throw new Error(`这不是一条两值的 background-position：${value}`);
  }
  return [parts[0] as string, parts[1] as string];
}

function axisOf(expression: string): PositionAxis {
  // `center` 是关键字形态的 50%——今天那条写死的声明就是它，两版对照要算得出同一个数。
  const trimmed = expression.trim();
  if (trimmed === 'center') {
    return { percent: 50, px: 0 };
  }
  const value = new Reader(tokenize(trimmed)).expression();
  if (value.n !== 0) {
    throw new Error(`位置里剩了一个无单位的数：${expression}`);
  }
  return { percent: value.p, px: value.l };
}

/** 把一条 `background-position` 的值解析成两轴。 */
export function positionOf(
  value: string,
  vars: Readonly<Record<string, string>> = {},
): { readonly x: PositionAxis; readonly y: PositionAxis } {
  const [x, y] = splitAxes(substitute(value, vars).trim());
  return { x: axisOf(x), y: axisOf(y) };
}

export interface Box {
  readonly width: number;
  readonly height: number;
}

/** `background-size: cover` 铺出来的那张图有多大。 */
export function coverSize(box: Box, image: Box): Box {
  const factor = Math.max(box.width / image.width, box.height / image.height);
  return { width: image.width * factor, height: image.height * factor };
}

/** 图的左上角落在盒子的第几像素。**负数是被裁在外面**，正数是这一侧露了底。 */
export function offsetOf(axis: PositionAxis, box: number, drawn: number): number {
  return (box - drawn) * (axis.percent / 100) + axis.px;
}

/** 图上 `(focusX, focusY)` 那一点最终落在窗口的第几像素。 */
export function focalPointOf(
  position: { readonly x: PositionAxis; readonly y: PositionAxis },
  focus: { readonly x: number; readonly y: number },
  box: Box,
  image: Box,
): { readonly x: number; readonly y: number } {
  const drawn = coverSize(box, image);
  return {
    x: offsetOf(position.x, box.width, drawn.width) + focus.x * drawn.width,
    y: offsetOf(position.y, box.height, drawn.height) + focus.y * drawn.height,
  };
}
