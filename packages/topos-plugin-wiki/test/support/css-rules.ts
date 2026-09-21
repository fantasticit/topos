/**
 * **一个只够回答「这条规则会不会落到这个元素上、赢不赢」的 CSS 读取器。**
 *
 * 为什么不 grep：`:hover` 数得出来，「它匹不匹配那颗按钮」「写了会不会被 antd 压掉」
 * 数不出来。本仓 `wiki-pane.module.css` 里那段长注释记着踩过的坑——短选择器
 * `(0,3,0)` 压不过 antd 的 `(0,4,0)`，写了等于没写，而屏幕上看起来像"样式没生效"。
 * 所以判据必须落到**真匹配 + 真比特异度**上。
 *
 * 它守不住什么（用的人必须知道）：
 *   - 不算 `@media` 条件、不算 `!important`、不算继承、不算 `var()` 求值；
 *   - 单个 `:is()` / `:not()` 取内部最高值、多个之间相加，`:where()` 记 0，
 *     别的伪类一律按一个类算；
 *   - 只做「同一次层叠里谁赢」，不证明浏览器最终画成什么样。
 *     那件事只有真引擎读 `getComputedStyle` 才算数。
 */

export interface CssRule {
  /** 逗号已拆开，一条一个。 */
  readonly selector: string;
  readonly declarations: ReadonlyMap<string, string>;
  /** 源序，同特异度时越大越赢。 */
  readonly order: number;
}

/** 注释里写满了色值与被否掉的旧写法，不去掉全是误报。 */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** 一段声明块（`a: b; c: d`）→ 属性表。运行期样式表交上来的 `cssText` 也走它。 */
export function parseDeclarations(body: string): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const piece of body.split(';')) {
    const at = piece.indexOf(':');
    if (at <= 0) {
      continue;
    }
    const property = piece.slice(0, at).trim();
    if (property !== '' && !property.startsWith('@')) {
      out.set(property, piece.slice(at + 1).trim());
    }
  }
  return out;
}

/** 按**顶层**逗号拆选择器列表：`:is(.a, .b)` 直接 split 会拆出两个非法选择器。 */
export function splitSelectors(list: string): readonly string[] {
  const pieces: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < list.length; i += 1) {
    const ch = list[i];
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
    } else if (ch === ',' && depth === 0) {
      pieces.push(list.slice(start, i));
      start = i + 1;
    }
  }
  pieces.push(list.slice(start));
  return pieces.map((one) => one.trim()).filter((one) => one !== '');
}

/**
 * 把一份样式表切成规则。嵌套（`@media` / `@supports`）里的规则照收，**条件被丢掉**
 * ——这里只回答"存不存在、赢不赢"，媒体条件由调用方自己在用例里说清楚。
 */
export function parseRules(css: string): readonly CssRule[] {
  const src = stripComments(css);
  const out: CssRule[] = [];
  let cursor = 0;
  while (cursor < src.length) {
    const open = src.indexOf('{', cursor);
    if (open < 0) {
      break;
    }
    const prelude = src.slice(cursor, open).trim();
    let depth = 1;
    let end = open + 1;
    while (end < src.length && depth > 0) {
      if (src[end] === '{') {
        depth += 1;
      } else if (src[end] === '}') {
        depth -= 1;
      }
      end += 1;
    }
    const body = src.slice(open + 1, end - 1);
    if (prelude.startsWith('@')) {
      // 条件块：把里面的规则原样收上来（关键帧除外，那不是选择器）。
      if (!prelude.startsWith('@keyframes')) {
        out.push(...parseRules(body).map((one) => ({ ...one, order: out.length + one.order })));
      }
    } else {
      for (const selector of splitSelectors(prelude)) {
        out.push({ selector, declarations: parseDeclarations(body), order: out.length });
      }
    }
    cursor = end;
  }
  return out;
}

/** 取到与 `(` 配对的 `)`。`:not()` 会嵌套，不能拿 `indexOf` 凑合。 */
function matchingParen(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '(') {
      depth += 1;
    } else if (text[i] === ')') {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }
  return text.length - 1;
}

/**
 * CSS Module 的选择器 → 能交给 `Element.matches()` 的选择器。
 *
 * 两件事：`:global(X)` 摘成 `X`（内部空白压掉，否则 `:global( .a )[b]` 会被读成
 * 后代关系而不是同一个复合选择器），本地类名换成构建产物里那串哈希。
 */
export function toDomSelector(selector: string, classes: Readonly<Record<string, string>>): string {
  /*
   * **逐个 token 去问，不能遍历 `Object.keys(classes)`**：打包器交给用例的那个样式
   * 对象是个 Proxy，`Object.keys()` 返回空数组，而 `classes.readerTools` 取得到值。
   * 照着键遍历的写法会静悄悄地一个都不替换，于是所有选择器都匹配不上、用例全绿——
   * 那是杀不死的绿，比红还糟（实测踩过一次）。
   */
  const rename = (chunk: string): string =>
    chunk.replace(/\.(-?[A-Za-z_][\w-]*)/g, (whole: string, name: string) => {
      const mapped = classes[name];
      return typeof mapped === 'string' && mapped !== '' ? `.${mapped}` : whole;
    });

  let text = '';
  let rest = selector;
  for (;;) {
    const at = rest.indexOf(':global(');
    if (at < 0) {
      text += rename(rest);
      break;
    }
    const close = matchingParen(rest, at + ':global'.length);
    text += rename(rest.slice(0, at));
    text += rest
      .slice(at + ':global('.length, close)
      .replace(/\s+/g, ' ')
      .trim();
    rest = rest.slice(close + 1);
  }
  return text.replace(/\s+/g, ' ').trim();
}

const STATE_PSEUDO = /:(?:hover|active|focus-visible|focus-within|focus)\b/g;

/** 去掉状态伪类，好把选择器交给一个静止的 DOM 去匹配。 */
export function withoutState(selector: string): string {
  const stripped = selector.replace(STATE_PSEUDO, '').trim();
  return stripped === '' ? '*' : stripped;
}

/**
 * 特异度三元组。`:where()` 记 0，单个 `:is()` / `:not()` 取内部最高、多个之间相加，
 * 其余伪类按一个类算——这一档足够分出本仓那几条长选择器的胜负，再细就要引解析器了。
 */
export function specificityOf(selector: string): readonly [number, number, number] {
  let text = selector;
  let extra: readonly [number, number, number] = [0, 0, 0];
  for (;;) {
    const found = /:(where|is|not|has)\(/.exec(text);
    if (found === null) {
      break;
    }
    const open = found.index + found[0].length - 1;
    const close = matchingParen(text, open);
    const inner = text.slice(open + 1, close);
    if (found[1] !== 'where') {
      /*
       * **同一个 `:not()` 里取最高，多个 `:not()` 之间相加。**
       *
       * 一律取最高是错的，而且错得刚好看不出来：antd 那条
       * `.ant-btn:not(:disabled):not(.ant-btn-disabled):active` 会被算成 (0,3,0)
       * 而不是 (0,4,0)，于是一条真的压不过它的短选择器照样判绿——变异检验当场
       * 抓到的就是这个（第三次变异杀不死）。
       */
      let widest: readonly [number, number, number] = [0, 0, 0];
      for (const one of splitSelectors(inner)) {
        const got = specificityOf(one);
        widest = [
          Math.max(widest[0], got[0]),
          Math.max(widest[1], got[1]),
          Math.max(widest[2], got[2]),
        ];
      }
      extra = [extra[0] + widest[0], extra[1] + widest[1], extra[2] + widest[2]];
    }
    text = text.slice(0, found.index) + text.slice(close + 1);
  }
  const ids = text.match(/#[\w-]+/g)?.length ?? 0;
  const classes =
    (text.match(/\.[\w-]+/g)?.length ?? 0) +
    (text.match(/\[[^\]]*\]/g)?.length ?? 0) +
    (text.match(/(?<!:):(?!:)[\w-]+/g)?.length ?? 0);
  const elements = text.match(/(?:^|[\s>+~])([a-zA-Z][\w-]*)/g)?.length ?? 0;
  return [ids + extra[0], classes + extra[1], elements + extra[2]];
}

/** 特异度 + 源序的比较：`a` 赢返回正数。 */
export function compareWeight(
  a: { readonly specificity: readonly [number, number, number]; readonly order: number },
  b: { readonly specificity: readonly [number, number, number]; readonly order: number },
): number {
  for (let i = 0; i < 3; i += 1) {
    const diff = (a.specificity[i] ?? 0) - (b.specificity[i] ?? 0);
    if (diff !== 0) {
      return diff;
    }
  }
  return a.order - b.order;
}
