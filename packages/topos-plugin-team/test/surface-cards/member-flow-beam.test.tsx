// @vitest-environment jsdom
/**
 * **还在跑的那位：卡边上一圈安静的「进行中」指示。**
 *
 * ## 它绑的是状态，不是装饰
 *
 * `TeamMemberCard.tsx` 里它的条件是 `member.status === 'running'`，非 running 一张都不挂。
 * 所以这一层要按 `control/rules/ux-design-principles.md` 第三节的运动三条来判：动效只表达状态、
 * 终态不许一直动、状态不能只靠颜色。它守住第二条（running 不是终态），此前栽在第三条上。
 *
 * ## 上一版为什么重写（判据都在下面钉着）
 *
 * 上一版是四层：九块钉死的彩色光斑（红橙粉紫蓝绿青）转圈 + 12s 色相漂移 + 一层
 * `blur(8px)` 的白雾 + 被拉高的 brightness / saturate。三条不成立：
 *
 *  1. **颜色不在语义轴上。** 本仓「进行中」是 `--tone-blue`（`topos-hig-global-ux`
 *     写着苹果蓝只留两处：焦点环与 `--tone-blue`）。一圈彩虹读得出「这块在发光」，
 *     读不出「蓝＝进行中」；而它与卡上的成员身份色 `--tone`、状态胶囊的蓝同框，
 *     §2.3「颜色留给状态，不要同时用来表达身份」当场失守。
 *  2. **那层白雾是 `topos-hig-global-ux` 整套撤掉的受触发光材质**，漏在了这里。
 *  3. **卡片是内容层**（HIG 两层模型里的安静工作面），而这圈光是整屏最抢眼的一处。
 *
 * 这一版：整圈 `--tone-blue` 的 2px 实边说「这张在跑」，一段硬边亮头沿边走说「它还在动」，
 * 外加一小段**紧贴亮头**的辉光。用户三轮的原话依次是「现状光斑的问题是太大了，可能是白雾
 * 造成的」「B 方案看不出来光圈」「用这个 css 动画，再边缘再叠加发光效果看看」——**光斑大是
 * 糊出来的**，所以撤的是那层糊开整张卡的雾，不是光本身；而收得太细太淡的那一版他也否了。
 * 方向是**锐利**，不是微弱。
 *
 * **画法由用户指定**：转的是一个真元素（`rotate`），不再有 `@property` 注册的角度——
 * 上一版那条「注册失效 ⇒ 声明作废 ⇒ 彩斑盖住正文」的悬崖，这一版连同它的兜底一起没有了。
 * 辉光那一层是他看过实机后明确要求加回来的，与 `topos-hig-global-ux` 撤掉的那层雾差在
 * 半径、附着对象与外溢范围三处（见那份 change 的 `design.md` D7）。
 *
 * 「够不够亮」不凭感觉定：下面那一组用例按 WCAG 1.4.11 非文本 3:1 算底环对卡片底的
 * 对比度，再按「亮头得比底环看得出来」算第二条。两条把 alpha 从两头夹住。
 *
 * ## 判据落在结构与样式源文件上，不落在颜色值
 *
 * 动效的观感（转多快、亮头多长）住在 `team-board.module.css`，**jsdom 不加载 CSS Module
 * 的样式表、也不求值媒体查询**——那些在这里断不了，写出来只会是假用例，验收靠实机截图。
 * 这里钉的是几件**删了就会安静错掉**的事：记号挂在谁身上、它只有一层、它的颜色只从
 * 语义 token 来、以及减少动态效果那一档退化成什么。
 *
 * 钩子名仍是 `data-member-flow`：它钉的是「这一张还在跑」这个记号在不在，与画法无关
 * ——画法已经换过四次，这个名字一次都没动过。
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { parseCss } from '../support/css-cascade.js';
import {
  MIN_NONTEXT_CONTRAST,
  compositeOver,
  contrastOfRgb,
  rgbOf,
  type Rgb,
} from '../support/contrast-support.js';

import { feed, renderBoard, type CardFeed } from './support.js';

afterEach(cleanup);

interface MemberSpec {
  readonly name: string;
  readonly status: string;
}

function memberRow(name: string, status: string): MemberSpec {
  return { name, status };
}

/** 一块名册：每一位先起手、再按要求落到那一档状态（经本插件自己的卡底稿折出来）。 */
function board(rows: readonly MemberSpec[]): CardFeed {
  return feed(
    ...rows.flatMap((row) => [
      {
        type: 'member.started',
        member: row.name,
        workItemId: `w-${row.name}`,
        expert: 'researcher',
        task: '在做的事',
      },
      ...(row.status === 'running'
        ? []
        : [
            {
              type: 'member.status',
              member: row.name,
              workItemId: `w-${row.name}`,
              status: row.status,
            },
          ]),
    ]),
  );
}

function cardOf(name: string): Element | null {
  return document.querySelector(`[data-member-name="${name}"]`);
}

describe('运行中的成员卡带一圈进行中指示', () => {
  it('只有 running 那张挂这层记号', () => {
    renderBoard(
      board([
        memberRow('跑着的', 'running'),
        memberRow('完事的', 'completed'),
        memberRow('砸了的', 'failed'),
      ]),
    );

    expect(cardOf('跑着的')?.querySelector('[data-member-flow]')).not.toBeNull();
    expect(cardOf('完事的')?.querySelector('[data-member-flow]')).toBeNull();
    expect(cardOf('砸了的')?.querySelector('[data-member-flow]')).toBeNull();
  });

  /**
   * **它不该被读屏念出来。** 名字与状态那两格已经说清了这张卡的一切，再念一遍空 span
   * 只是噪音。
   */
  it('这层记号对读屏隐藏', () => {
    renderBoard(board([memberRow('跑着的', 'running')]));

    expect(cardOf('跑着的')?.querySelector('[data-member-flow]')?.getAttribute('aria-hidden')).toBe(
      'true',
    );
  });

  /**
   * **两层封顶：一圈实边 + 一层紧贴亮头的辉光。**
   *
   * 上一版是三层（亮线 / 内壁辉映 / 外溢白雾），后两件是材质，正是
   * `topos-hig-global-ux` 那一轮撤掉的东西。这一版留的第二层只有辉光，且它的半径与
   * 附着范围另有用例管着。**再叠第三层不会让任何别的用例变红**，所以这条在这里钉住。
   */
  it('这层记号最多两层', () => {
    renderBoard(board([memberRow('跑着的', 'running')]));
    const flow = cardOf('跑着的')?.querySelector('[data-member-flow]');

    expect(flow?.childElementCount).toBe(2);
    expect([...(flow?.children ?? [])].every((one) => one.childElementCount === 0)).toBe(true);
  });
});

/**
 * 样式源文件那一半：**删了不报错、屏幕上却安静错掉**的几处。
 */
describe('进行中指示的画法，钉在样式源文件上', () => {
  const css = readFileSync(
    path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../src/surface-cards/member-board.module.css',
    ),
    'utf8',
  ).replace(/\/\*[\s\S]*?\*\//gu, '');

  /**
   * 取一条规则的声明块：从选择器起到**第一个** `}`。
   *
   * 声明里没有花括号，所以这一刀足够；`@media` 那一段因此取到的正是它里面第一条规则的
   * 声明——那条规则就是那个转着的楔形，这里要的就是它。
   */
  function blockOf(selector: string): string {
    const at = css.indexOf(selector);
    return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
  }

  /**
   * 某段声明**所属的那条规则**（选择器 + 声明），从上一个 `}` 之后切到它自己的 `}`。
   *
   * 要这个是因为 `.beamGlow::after` 在这一段里出现三回：与实边共用的那条、它自己那条、
   * 以及两档降级里的。按选择器取块会取到哪一条全看运气，而这里真正要问的是
   * **"那处模糊长在谁身上"**。
   */
  function ruleAround(text: string, needle: string): string {
    const at = text.indexOf(needle);
    if (at < 0) {
      return '';
    }
    const start = text.lastIndexOf('}', at);
    return text.slice(start + 1, text.indexOf('}', at));
  }

  /** 这层记号名下的全部规则：从 `.beam` 起，到下一条与它无关的规则为止。 */
  const section = css.slice(
    css.indexOf('.beam {'),
    css.indexOf(".expert[data-member-status='completed']"),
  );
  const spin = blockOf('.beamEdge::after,');
  const reducedByQuery = blockOf('@media (prefers-reduced-motion: reduce)');
  const reducedBySetting = blockOf(":global(html[data-motion='reduce']) .beamEdge::after,");

  /**
   * **转的必须是一个真元素，不是一个注册出来的角度。**
   *
   * 上一版把 `--beam-angle` 用 `@property` 注册成 `<angle>` 才插得动值。那条路有一个安静
   * 的悬崖：引擎不认 `@property` 时属性回到未注册、`var()` guaranteed-invalid、带着它的
   * 声明整条作废——而上一版四层里恰好有一层的背景不含 `var()`，于是 mask 没了、背景还在，
   * 彩斑满卡盖住正文。**这一版转 `rotate`，一个普通的可动画属性**，那一整类故障连同它的
   * 兜底一起不存在。改回去不会让别的任何用例变红，所以这条钉在这儿。
   */
  it('不靠 @property 注册的角度来转', () => {
    expect({ property: css.includes('@property'), angle: css.includes('--beam-angle') }).toEqual({
      property: false,
      angle: false,
    });
  });

  it('有一条把元素推满一圈的关键帧，而那个楔形匀速无限跑它', () => {
    const keyframes = /@keyframes\s+(beam-[\w-]+)\s*\{([\s\S]*?)\n\}/u.exec(css);
    const name = keyframes?.[1] ?? '';

    expect(/rotate:\s*1turn/u.test(keyframes?.[2] ?? '')).toBe(true);
    expect(
      new RegExp(`animation:\\s*${name}\\s+[\\d.]+s\\s+linear\\s+infinite`, 'u').test(spin),
    ).toBe(true);
  });

  /**
   * **转着的那个方块必须是正方形。**
   *
   * 名册里的卡是整行长条（实测 1480×230 上下），高只有宽的六分之一。照示例那样写成
   * `200% × 200%`，方块转到 90° 时短边盖不住卡的长边，亮头会在左右两侧凭空缺一块——
   * 而这件事只在窄高比下显形，方方正正的演示卡上永远看不出来。
   */
  it('转着的那个方块与卡的长宽比无关', () => {
    expect(/aspect-ratio:\s*1/u.test(spin)).toBe(true);
  });

  /**
   * **颜色只从语义轴来。**
   *
   * 这一条钉的就是重写的理由本身：上一版引的是 `--beam-1..8` 那张照抄来的第三方色板，
   * 屏幕上读得出「在发光」，读不出「蓝＝进行中」。判据是**引用了哪些 token**（结构），
   * 不是那些 token 该是什么色值（那随主题变，也是 `no-presentation-assertion` 禁的）。
   */
  it('这一圈只引语义色 --tone-blue，不引别的色板', () => {
    const vars = new Set(
      [...section.matchAll(/(?:hsl|rgb)\(\s*var\((--[\w-]+)/gu)].map((one) => one[1]),
    );

    expect([...vars]).toEqual(['--tone-blue']);
  });

  /**
   * **渐变里不许出现裸 `transparent`。**
   *
   * 部分引擎按 transparent **black** 插值，亮头的尾端会压出一道脏边——那是一条只在
   * 某些引擎上显形、在开发机上永远看不见的毛病。同色的 `/ 0` 只插 alpha 这一维。
   */
  it('渐变一律用同色的 / 0，不写裸 transparent', () => {
    expect(section.includes('transparent')).toBe(false);
  });

  /**
   * **辉光是一层，不是又一套材质。**
   *
   * 用户 2026-09-18 明确要求在边缘叠一层发光，而他同一轮里指认的毛病正是"光斑太大，
   * 可能是白雾造成的"。所以这一层有一条硬上限：**半径不许再回到 8px 那一档**；
   * 色相漂移与提亮（上一版那套 `hue-rotate` / `brightness` / `saturate`）一个都不许回来。
   */
  it('只有辉光那一层带模糊，半径不超过 4px', () => {
    const blurs = [...section.matchAll(/blur\(([\d.]+)px\)/gu)].map((one) => Number(one[1]));
    const owner = ruleAround(section, 'blur(');

    expect(blurs.length).toBe(1);
    expect(blurs[0]).toBeLessThanOrEqual(4);
    // 长在辉光那一层自己身上，不在与实边共用的那条规则里——共用了，那圈实边就跟着糊。
    expect({ glow: owner.includes('.beamGlow'), edge: owner.includes('.beamEdge') }).toEqual({
      glow: true,
      edge: false,
    });
  });

  it('不漂色相、不提亮', () => {
    expect(/hue-rotate\(|brightness\(|saturate\(/u.test(section)).toBe(false);
  });

  /**
   * **辉光那条带子有上限，因为它是"光斑大不大"的唯一决定因素。**
   *
   * 实测（Chromium 逐像素）：1 / 2 / 3 / 5 / 8 / 12px 的带子，辉光分别漫进卡内
   * 0 / 0 / 2 / 4 / 7 / 11px——**模糊半径与不透明度都不改变这个数**（带子把它关住了），
   * 所以守住它就等于守住"不许再糊成一片"。上限取 4px：再宽一档（5px）就漫到 4px，
   * 而 8px 那一档漫到 7px，正是用户两次点名的"光斑太大"。
   *
   * 当前值 2px（用户 2026-09-18 拍板）比上限紧得多，这条守的是**别人顺手改回去**。
   */
  it('辉光那条贴边带不宽于 4px', () => {
    /*
     * 取**最后一处** `.beamGlow {`：它先在与实边共用的那条规则里出现过一次
     * （`.beamEdge,` 打头，只管抠法、不带 `padding`），自己那条在后面。取第一处会永远
     * 读不到 `padding`——用例看起来在守带宽，实际守的是另一条规则。
     */
    const at = css.lastIndexOf('.beamGlow {');
    const band = /padding:\s*([\d.]+)px/u.exec(css.slice(at, css.indexOf('}', at)))?.[1] ?? '99';

    expect(Number(band)).toBeLessThanOrEqual(4);
  });

  /**
   * **描边得有宽度。** 用户否掉的那一版是 1px：撤掉雾之后，发丝粗的一道边在余光里
   * 抓不到，「看不出来光圈」说的就是这个。宽度与对比度是两件事，一条边可以很亮却
   * 很细——所以这一条单独钉。
   */
  it('描边不细于 2px', () => {
    const padding = /padding:\s*([\d.]+)px/u.exec(blockOf('.beamEdge {'))?.[1] ?? '0';

    expect(Number(padding)).toBeGreaterThanOrEqual(2);
  });

  /**
   * **减少动态效果那一档：转着的楔形整个不画，那圈实边留着。**
   *
   * 两个判据都要给：系统偏好走媒体查询，应用内那个「动效 · 始终减少」写的是
   * `html[data-motion='reduce']`，它**不会**让媒体查询匹配。
   *
   * 撤的是整个楔形而不是它的动画：停掉动画只会把亮头钉死在某个没人挑过的相位上。
   * 更不写 `animation-duration: 0.01ms`（§3.3）。
   */
  it.each([
    ['系统偏好', reducedByQuery],
    ['应用内设置', reducedBySetting],
  ])('%s 那一档把转着的那层整个不画，而不是假装还有动画', (_name, block) => {
    expect({
      hidden: /display:\s*none/u.test(block),
      faked: /0\.01ms/u.test(block) || /animation-duration/u.test(block),
    }).toEqual({ hidden: true, faked: false });
  });

  /**
   * **「静止」不等于「撤掉」。** 那圈实边必须画在**任何一档降级之外**——写进降级块里的
   * 话，不降级的那条路上它就没有了；而它正是这一档剩下的唯一那句"这张还在跑"。
   */
  it('那圈实边不住在任何一档降级块里', () => {
    const edge = blockOf('.beamEdge {');

    expect(/background-image:\s*linear-gradient/u.test(edge)).toBe(true);
    expect(css.indexOf('.beamEdge {')).toBeLessThan(
      css.indexOf('@media (prefers-reduced-motion: reduce)'),
    );
  });
});

/**
 * **那圈边够不够亮，是算出来的，不是调出来的。**
 *
 * 用户否掉第一稿的原话是「B 方案看不出来光圈」。"看得出来"要有一条能算的线，否则
 * 下一次仍旧是凭感觉来回改：
 *
 *  - **下限**：底环压在它真正落到的底上，对卡片底要过 WCAG 1.4.11 非文本 3:1。低于
 *    这条线就是"看不出来"。
 *  - **上限**：底环越实，压在它上面那段 alpha 拉满的亮头就越没有明暗差可言——**走没走
 *    动也就读不出来了**，而"它还在动"正是这一层比状态胶囊多说的那句话。
 *
 * 两条从两头夹住 `--beam-tint` 的 alpha：调低它下限那条红，调高它上限那条红。
 *
 * ## 合成模型与真引擎对过账
 *
 * 那 2px 压在卡片自己那 1px 边框上，所以底环的合成底是 `--border` 而不是卡片底。
 * Chromium 逐像素量到的（截图交给同一引擎解码取 `getImageData`，deviceScaleFactor=1）：
 * 亮色档底环 `rgb(78,148,225)`、暗色档 `rgb(63,121,185)`，与这里按 source-over 算出来
 * 的逐通道吻合；对比度亮 3.16 / 暗 3.84，亮头对底环 1.55 / 1.67。
 *
 * **不断言任何色值**（那是表现层、也随主题变），断言的是这两个比值。
 */
describe('进行中指示的亮度，夹在两条对比度线之间', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  /*
   * 设计 token 经 `@topos/ui` 的公开入口读（插件界面自己也是从这里引同一份），不按路径伸进宿主；
   * 该入口是一份 `@import` 垫片，顺着它读到真身。
   */
  const tokenEntry = createRequire(import.meta.url).resolve('@topos/ui/shared/theme/tokens.css');
  const imported = /@import\s+['"]([^'"]+)['"]/u.exec(readFileSync(tokenEntry, 'utf8'))?.[1];
  const tokens = parseCss(
    readFileSync(
      imported === undefined ? tokenEntry : path.resolve(path.dirname(tokenEntry), imported),
      'utf8',
    ),
  );
  const board = parseCss(
    readFileSync(path.resolve(here, '../../src/surface-cards/member-board.module.css'), 'utf8'),
  );

  type Scheme = 'light' | 'dark';

  /** 亮色档只看 `:root`；暗色档是 `:root` 被 `:root[data-scheme='dark']` 覆盖后的结果。 */
  function tokenOf(name: string, scheme: Scheme): string {
    const wanted = scheme === 'light' ? [':root'] : [':root', ":root[data-scheme='dark']"];
    let value: string | undefined;
    for (const one of tokens.declarations) {
      if (wanted.includes(one.selector) && one.property === name && one.media.length === 0) {
        value = one.value;
      }
    }
    if (value === undefined) {
      throw new Error(`tokens.css 里没有 ${name}`);
    }
    return value;
  }

  /** `.beam` 上那条 `--beam-tint` 的 alpha——这一版唯一可调的那个数。 */
  const tint = Number(
    /\/\s*([\d.]+)\s*\)/u.exec(
      board.declarations.find((one) => one.selector === '.beam' && one.property === '--beam-tint')
        ?.value ?? '',
    )?.[1] ?? Number.NaN,
  );

  function paintsOf(scheme: Scheme): {
    readonly ring: Rgb;
    readonly head: Rgb;
    readonly card: Rgb;
  } {
    const head = rgbOf(tokenOf('--tone-blue', scheme));
    return {
      head,
      ring: compositeOver(head, tint, rgbOf(tokenOf('--border', scheme))),
      card: rgbOf(tokenOf('--card', scheme)),
    };
  }

  const SCHEMES: readonly Scheme[] = ['light', 'dark'];

  it('浓度是从样式表里读出来的一个数，不是这份用例自己编的', () => {
    expect(tint).toBeGreaterThan(0);
    expect(tint).toBeLessThan(1);
  });

  it.each(SCHEMES)('%s：底环对卡片底过非文本 3:1', (scheme) => {
    const { ring, card } = paintsOf(scheme);

    expect(contrastOfRgb(ring, card)).toBeGreaterThanOrEqual(MIN_NONTEXT_CONTRAST);
  });

  /**
   * 1.5:1 的来历：实测那一组里，底环 alpha 每抬 0.05，这个比值掉约 0.1（亮色档
   * 0.65 → 1.55、0.70 → 1.46、0.75 → 1.36）。1.5 是**再抬一档就会越过**的位置
   * ——它钉的不是"好看"，是"再实一点，那段亮头就没了"。
   */
  it.each(SCHEMES)('%s：亮头比底环仍读得出来', (scheme) => {
    const { head, ring } = paintsOf(scheme);

    expect(contrastOfRgb(head, ring)).toBeGreaterThanOrEqual(1.5);
  });
});
