/**
 * **状态胶囊的样式住在样式表里，且每一档都配到了色。**
 *
 * ## 这一份为什么存在
 *
 * 那枚胶囊此前只归外部 Agent 用，类名与属性都叫 `external`；`turnStateOf` 把主 Agent
 * 与外部 Agent 的状态合成一个闭集之后，**同一枚胶囊两边都在用**，而名字还说着 external
 * ——`rules/ux-design-principles.md` §4.2「同一类东西用同一套视觉语言」，语言统一了名字
 * 就得跟上。
 *
 * 更要命的是**色**：上一轮这份样式表在避让清单上，八档色只能由组件用
 * `style` 把 token 引用注进去。那是权宜之计——颜色属于样式表，token 引用也一样
 * （`rules/frontend-theming.md` 方式 B）。搬回来之后，"每一档都有色"这件事在 TypeScript
 * 那边就没人守了（那张 `Record<Exclude<TurnState, 'settled'>, string>` 的穷举保证随表一起
 * 消失），所以这里接上：**闭集的每一个键都要在样式表里找得到自己的那一条**。
 *
 * ## 判据落在结构上，不落在色值
 *
 * 断言颜色是表现层（`topos/no-presentation-assertion` 也禁），而且色值本来就随主题变。
 * 这里问的全是结构：名字在不在、映射齐不齐、规则有没有消费者、缩进靠的是不是缩进。
 *
 * ## jsdom 量不到的那一半
 *
 * 缩进到底缩了几个像素、窄窗口下退让到多少，jsdom 不做布局（`getBoundingClientRect`
 * 全是 0），量不出来。那一半由无头 Chrome 实测，数字记在
 * `openspec/changes/topos-team-external-convergence/tasks.md` 里。这一份守的是**规则在不在**
 * ——同一条坦白 `answer-card-height.test.ts` 与 `skill-install-path-wraps.test.ts` 都写过。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { TURN_LABELS } from '@/features/conversation/ui/transcript/AppTranscript.js';

const SELF = fileURLToPath(import.meta.url);
const PACKAGE = path.resolve(path.dirname(SELF), '../../../../..');
const TRANSCRIPT = path.join(PACKAGE, 'src/features/conversation/ui/transcript');

const CSS = readFileSync(path.join(TRANSCRIPT, 'app-transcript.module.css'), 'utf8');
const TSX = readFileSync(path.join(TRANSCRIPT, 'AppTranscript.tsx'), 'utf8');

/** 某个选择器那一块的声明正文。这份文件里没有同名的第二块。 */
function blockOf(selector: string): string {
  const at = CSS.indexOf(`${selector} {`);
  if (at === -1) {
    return '';
  }
  const from = CSS.indexOf('{', at);
  return CSS.slice(from + 1, CSS.indexOf('}', from))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * `src/` 与 `test/` 下所有源码，用来证明某个名字**全仓**零命中。
 *
 * **这一份自己不算数**：它正文里写着那几个旧名字（要说清楚守的是什么），扫上自己会让
 * 每一条"零命中"永远红着。
 */
function sourceFiles(): readonly string[] {
  return ['src', 'test'].flatMap((dir) => {
    const root = path.join(PACKAGE, dir);
    return readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((name) => /\.(ts|tsx|css)$/.test(name))
      .map((name) => path.join(root, name))
      .filter((file) => file !== SELF);
  });
}

/**
 * 一份源码里**真正会跑的那部分**——注释剥掉。
 *
 * 扫的是"还有没有人用这个名字"，而注释正是**解释这次改名**的地方（旧名字必须写得出来，
 * 否则下一个人无从知道 `.turnState` 是从哪儿来的、为什么不该叫 external）。把散文算成
 * 命中，等于逼着改名的人删掉改名的理由。
 *
 * `//` 前面要求空白或行首：`https://` 里那两道斜杠前面是冒号，不会被当成行注释。
 */
function codeOf(file: string): string {
  return readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|\s)\/\/.*$/gm, ' ');
}

function filesMatching(pattern: RegExp): readonly string[] {
  return sourceFiles()
    .filter((file) => pattern.test(codeOf(file)))
    .map((file) => path.relative(PACKAGE, file));
}

/** 样式表里的选择器。**先剥注释**：注释里出现过 `{`（`className={undefined}`）。 */
function selectors(): readonly string[] {
  return [...CSS.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{/g)].map((match) =>
    (match[1] as string).replace(/\s+/g, ' ').trim(),
  );
}

describe('状态胶囊的名字', () => {
  /**
   * **不留一个名字说 external、实际两边都在用的类。**
   *
   * 这一条同时守住"改名只改了一半"：旧名字留在样式表里（成了死规则）或留在组件里
   * （`styles.externalState` 恒为 `undefined`，`className={undefined}` 一声不响什么都不上，
   * 类型、构建、lint 全绿）——本仓真出过后者，见 `.externalTurn` 那段注释。
   */
  it('旧类名在这个包里零命中', () => {
    expect(filesMatching(/external[sS]tate\b/)).toEqual([]);
  });

  it('胶囊的状态钩子与段根同名同值，不另起一个说 external 的名字', () => {
    expect(filesMatching(/data-external-status/)).toEqual([]);
    expect(TSX).toMatch(/className=\{styles\.turnState\}/);
  });
});

describe('胶囊的色', () => {
  /**
   * **颜色回到样式表。** 组件里再出现 `--tone` 的内联注入，这一条就红——它是那份权宜
   * 之计的形状本身。
   */
  it('组件不再注入色，也不再自带一张色表', () => {
    expect(TSX).not.toMatch(/TURN_TONES/);
    expect(TSX).not.toMatch(/'--tone':/);
  });

  /**
   * **穷举，不留暗档**（`rules/ux-design-principles.md` §2.1）。闭集的键从
   * {@link TURN_LABELS} 来——两张表分别维护正是这次要修的毛病本身。
   */
  it('闭集里每一档都在样式表里配了色', () => {
    const missing = Object.keys(TURN_LABELS).filter(
      (state) => !new RegExp(`\\.turnState\\[data-turn-state='${state}'\\]`).test(CSS),
    );

    expect(missing).toEqual([]);
  });

  it('确实扫到了档位，不是在拿一张空表比', () => {
    expect(Object.keys(TURN_LABELS).length).toBeGreaterThan(6);
  });

  /** `settled` 那一档整个不渲染，样式表里也不该替它留一条。 */
  it('缺省档没有色规则', () => {
    expect(CSS).not.toMatch(/\[data-turn-state='settled'\]/);
  });
});

describe('已经没人消费的规则', () => {
  /**
   * **`data-assistant-status` 已经被 `data-turn-state` 取代**，全仓没有任何一处再写出这个
   * 属性（`data-assistant-status-line` 是另一个属性，属性选择器匹配不到它）。样式表里那
   * 三条相位着色规则因此是死代码。
   */
  it('那个属性没有生产者，样式表里也没有规则', () => {
    expect(filesMatching(/data-assistant-status(?!-)/)).toEqual([]);
  });
});

describe('成员段不再单独成段，因此也没有缩进规则（D10 / D14）', () => {
  /**
   * **成员的执行流并进了名册里那一位自己的卡**，顶层不再有"成员段"这种东西——
   * 那条缩进规则于是没有作用对象。
   *
   * 吸附不到落点时它仍会在顶层出现（成员的身份三帧不落盘，回放时名册卡不在场），
   * **但那时也不缩进**：缩进说的是"被名册里那一位派出来的"，而名册不在场时这句话
   * 无从说起。合并那一层由 `team-member-merge.test.tsx` 钉，这里守的是样式表这一侧
   * 不许再长出第二套身份表达。
   */
  it('样式表里没有按成员挑出来的那一档', () => {
    expect(blockOf(".assistant[data-turn-owner='member']")).toBe('');
  });

  /** 团长段与直接 `@` 段一格未动——它们本来就不从属于谁。 */
  it('团长段与直接 @ 段也没有自己的缩进', () => {
    expect(blockOf(".assistant[data-turn-owner='host']")).toBe('');
    expect(blockOf(".assistant[data-turn-owner='external']")).toBe('');
  });

  /**
   * **身份不许变回色带。** 用户明确否过左侧色带；`rules/ux-design-principles.md` §2.3
   * 也写着语义色调只给图标、标记与细边，且颜色留给状态、不同时表达身份。
   * 这一条守的是"别在合并之后换个地方把它加回来"。
   */
  it('段根那一层不靠语义色调、左边框或底色表达身份', () => {
    const assistant = blockOf('.assistant');
    expect(assistant).not.toMatch(/--tone/);
    expect(assistant).not.toMatch(/border-left|border-inline-start/);
  });
});

describe('选择器不依赖第三方组件的内部结构', () => {
  /**
   * **本仓两处栽在「antd 把 children 包在一层 span 里」上**（实测 DOM 证伪，antd 直接
   * 渲染 children），那条 `.head > span` 于是命中每一个子元素，整行散架
   * （`rules/ux-design-principles.md` §4.5）。
   *
   * 守的是**那一类错误**：凡是碰到第三方类名（`:global(.ant-…)`）的选择器，每一段都必须
   * 是类名或属性——一旦出现元素名（`span` / `div` / `p`），那就是在赌别人的 DOM 长什么样。
   */
  it('凡是碰 antd 的选择器，每一段都是类名，没有一处赌元素名', () => {
    const gambling = selectors()
      .filter((selector) => selector.includes(':global(.ant-'))
      .filter((selector) =>
        selector
          .replace(/:global\([^)]*\)/g, ' G ')
          .split(/[\s>+~,]+/)
          .some((token) => /^[a-z]/.test(token)),
      );

    expect(gambling).toEqual([]);
  });

  it('确实扫到了 antd 那几条，不是在拿一个空集合比', () => {
    expect(CSS.match(/:global\(\.ant-/g)?.length ?? 0).toBeGreaterThan(3);
  });
});

describe('这几块都真的存在', () => {
  /** 选择器改了名，上面几条不许悄悄变成空转。 */
  it('胶囊与段根那几块都在', () => {
    for (const selector of ['.turnState', '.turnState i', '.assistant', '.head', '.body']) {
      expect(blockOf(selector)).not.toBe('');
    }
  });
});
