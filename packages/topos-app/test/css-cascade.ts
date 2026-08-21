/**
 * **一个够用的层叠计算器**，给玻璃那两条审计用（`glass-cascade` 与 `glass-backdrop-budget`）。
 *
 * 为什么要自己算：这两条审计要判的都是"层叠之后谁赢"，而不是"文件里写了什么"。
 * 旧那条审计正是栽在这上面——它比对两个声明块的字面值，于是"暗色档把整个无障碍
 * 媒体块压掉了"这种事一条都测不出来（媒体查询不加特异度，而它根本没算特异度）。
 *
 * **它守得住什么**：给定一组根节点属性 + 一组生效的媒体条件，某条声明最终由哪一条
 * 规则给出——层（`@layer`）→ 特异度 → 源序，三级依次比较。层与特异度这两级正是
 * 出过事的那两级。
 *
 * **它守不住什么**（用的人必须知道）：
 *
 *   - 它不是浏览器。它证明不了目标引擎**支持** `@layer`、`backdrop-filter` 或
 *     `prefers-reduced-transparency`；只证明"如果按 CSS 的层叠规则算，结果是这样"。
 *   - `var()` 只做一层直查（`--a: var(--b)` 不递归），够这两条审计用，别拿去算别的。
 *   - 选择器只解析到 `元素[属性][属性]` 与后代组合子这一档；`:is()` / `:where()` /
 *     `:not()` 里的特异度按 0 算。玻璃这两份文件里没有那些东西，加进来就要一起改。
 *   - 不算 `!important`、不算内联样式、不算继承。
 *
 * 要真的证明"浏览器里算出来是这样"，只能起真浏览器读 `getComputedStyle`；这个包
 * 跑在 jsdom 上，运行时依赖是点名白名单（`test/package/dependency-audit.test.ts`），
 * 为此拉一个浏览器进来不划算。**所以这一层守的是层叠，不是渲染。**
 */

export interface CssDeclaration {
  /** 属性名，例如 `--glass-tint` 或 `backdrop-filter`。 */
  readonly property: string;
  readonly value: string;
  /** 这条声明所属规则的选择器（逗号已拆开，一条一个）。 */
  readonly selector: string;
  /** 所在层的名字，未分层为 `undefined`。 */
  readonly layer: string | undefined;
  /** 包着它的媒体条件，由外到内。 */
  readonly media: readonly string[];
  /** 源序。 */
  readonly order: number;
}

export interface ParsedCss {
  /** 层名按**生效顺序**排列：越靠后越赢。 */
  readonly layers: readonly string[];
  readonly declarations: readonly CssDeclaration[];
}

/** 去掉注释——注释里写满了色值、链接和被否掉的旧写法，不去掉全是误报。 */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

interface Frame {
  readonly layer: string | undefined;
  readonly media: readonly string[];
}

function declarationsOf(body: string): readonly { property: string; value: string }[] {
  return body.split(';').flatMap((piece) => {
    const at = piece.indexOf(':');
    if (at <= 0) {
      return [];
    }
    const property = piece.slice(0, at).trim();
    return property === '' ? [] : [{ property, value: piece.slice(at + 1).trim() }];
  });
}

/** 找到与 `open` 位置那个 `{` 配对的 `}`。 */
function matchingBrace(css: string, open: number): number {
  let depth = 0;
  for (let at = open; at < css.length; at += 1) {
    if (css[at] === '{') {
      depth += 1;
    } else if (css[at] === '}') {
      depth -= 1;
      if (depth === 0) {
        return at;
      }
    }
  }
  return css.length;
}

export function parseCss(source: string): ParsedCss {
  const css = stripComments(source);
  const layers: string[] = [];
  const declarations: CssDeclaration[] = [];
  let order = 0;

  const noteLayer = (name: string): void => {
    if (name !== '' && !layers.includes(name)) {
      layers.push(name);
    }
  };

  const walk = (text: string, frame: Frame): void => {
    let at = 0;
    while (at < text.length) {
      const open = text.indexOf('{', at);
      const semi = text.indexOf(';', at);
      // `@layer a, b;` 这类没有块的语句：它只用来钉层序。
      if (semi >= 0 && (open < 0 || semi < open)) {
        const statement = text.slice(at, semi).trim();
        if (statement.startsWith('@layer')) {
          for (const name of statement.slice('@layer'.length).split(',')) {
            noteLayer(name.trim());
          }
        }
        at = semi + 1;
        continue;
      }
      if (open < 0) {
        return;
      }
      const prelude = text.slice(at, open).trim();
      const close = matchingBrace(text, open);
      const body = text.slice(open + 1, close);
      if (prelude.startsWith('@layer')) {
        const name = prelude.slice('@layer'.length).trim();
        noteLayer(name);
        walk(body, { layer: name === '' ? frame.layer : name, media: frame.media });
      } else if (prelude.startsWith('@media')) {
        walk(body, {
          layer: frame.layer,
          media: [...frame.media, prelude.slice('@media'.length).trim()],
        });
      } else if (!prelude.startsWith('@')) {
        for (const selector of prelude.split(',')) {
          const trimmed = selector.trim().replace(/\s+/g, ' ');
          if (trimmed === '') {
            continue;
          }
          for (const declaration of declarationsOf(body)) {
            declarations.push({
              ...declaration,
              selector: trimmed,
              layer: frame.layer,
              media: frame.media,
              order,
            });
            order += 1;
          }
        }
      }
      at = close + 1;
    }
  };

  walk(css, { layer: undefined, media: [] });
  return { layers, declarations };
}

/** 特异度三元组 `[id, 类/属性/伪类, 元素]`。 */
export function specificityOf(selector: string): readonly [number, number, number] {
  const ids = selector.match(/#[\w-]+/g)?.length ?? 0;
  const classes =
    (selector.match(/\.[\w-]+/g)?.length ?? 0) +
    (selector.match(/\[[^\]]*\]/g)?.length ?? 0) +
    (selector.match(/(?<!:):(?!:)[\w-]+/g)?.length ?? 0);
  const elements = selector
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[.#][\w-]+/g, ' ')
    .replace(/::?[\w-]+(\([^)]*\))?/g, ' ')
    .split(/[\s>+~]+/)
    .filter((piece) => /^[a-zA-Z][\w-]*$/.test(piece)).length;
  return [ids, classes, elements];
}

function compareSpecificity(
  left: readonly [number, number, number],
  right: readonly [number, number, number],
): number {
  for (let at = 0; at < 3; at += 1) {
    const diff = (left[at] ?? 0) - (right[at] ?? 0);
    if (diff !== 0) {
      return diff;
    }
  }
  return 0;
}

/**
 * 层的胜负：**未分层的赢过任何一层**（普通声明的规则），分层的按声明顺序，越靠后越赢。
 */
function layerRank(layer: string | undefined, layers: readonly string[]): number {
  if (layer === undefined) {
    return layers.length;
  }
  const at = layers.indexOf(layer);
  return at < 0 ? layers.length : at;
}

/** 在一组**都已确认匹配**的声明里，按层 → 特异度 → 源序挑出赢的那一条。 */
export function winnerOf(
  candidates: readonly CssDeclaration[],
  layers: readonly string[],
): CssDeclaration | undefined {
  return candidates.reduce<CssDeclaration | undefined>((best, next) => {
    if (best === undefined) {
      return next;
    }
    const byLayer = layerRank(next.layer, layers) - layerRank(best.layer, layers);
    if (byLayer !== 0) {
      return byLayer > 0 ? next : best;
    }
    const bySpecificity = compareSpecificity(
      specificityOf(next.selector),
      specificityOf(best.selector),
    );
    if (bySpecificity !== 0) {
      return bySpecificity > 0 ? next : best;
    }
    return next.order > best.order ? next : best;
  }, undefined);
}

/**
 * 根节点上的属性选择器判定。只认 `html[a='b'][c='d']` 这一档形态——玻璃的 token
 * 全定义在根节点上，多一个后代组合子就说明有人改了形态，这时应当**判不匹配**并
 * 让用例红掉，而不是猜。
 */
export function matchesRoot(
  selector: string,
  attributes: Readonly<Record<string, string>>,
): boolean {
  const shape = /^html((?:\[[\w-]+='[^']*'\])*)$/.exec(selector);
  if (shape === null) {
    return false;
  }
  return [...(shape[1] ?? '').matchAll(/\[([\w-]+)='([^']*)'\]/g)].every(
    (pair) => attributes[pair[1] ?? ''] === pair[2],
  );
}
