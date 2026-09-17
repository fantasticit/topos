/**
 * **还在跑的那位：一束光绕着卡边转。**
 *
 * ## 为什么这条动效值得一个用例
 *
 * 它不是装饰：一屏名册里「谁还在干活」此前只靠左边那条 2px 色带说，而那条带子
 * 与「已完成」的灰带只差一个颜色——扫一眼分不出来。光晕是唯一一个**非文字、扫一眼
 * 就到**的运行记号。
 *
 * **它换过三次画法**（SVG 彩带 → 不动的彩色雾 → 绕圈的光束），而下面那两条断言一个字
 * 都没改过——这正是当初把判据放在结构上的意义。
 *
 * **不是唯一的状态记号**，这一条别说过头：话题徽标按状态分档、徽标里的字也不一样
 * （「运行中」/「已完成」/「失败」）。光晕解决的是"没人逐张去读徽标"。
 *
 * ## 判据落在结构上，不落在 CSS
 *
 * 动效本身（转多快、几个色相、呼吸多深、`prefers-reduced-motion` 那一档停成什么样）
 * 住在 `team-board.module.css` 里。**jsdom 不加载 CSS Modules 的样式表，也不求值
 * 媒体查询**——那几样在这里一条都断不了，写出来的只会是假用例。它们的验收靠实机
 * 截图（亮暗两档 + 减少动态效果那一档连拍比对），不靠这份文件。
 *
 * 这里钉的是**它出现的条件**：只有 `running` 那张卡才挂这层记号，其余状态一张都不挂。
 * 挂错了的后果是用户以为一个已经收尾的成员还在跑。
 *
 * **钩子名是 `data-member-flow` 而不是某个画法的名字**：它钉的是"这一张还在跑"这个
 * 记号在不在。画法从 SVG 彩带换成 conic 光晕时，这两条断言一个字都不用改——这正是
 * 当初把判据放在结构上的意义。
 *
 * ## 那条静态左色带已经撤掉了
 *
 * 它当初留着的理由是「`prefers-reduced-motion` 下动画被关掉，那时'在跑'这个事实
 * 只由动画表达，会随动画一起消失」。**这个理由不成立**：那一档只停动画、从不撤
 * 记号（`team-board.module.css` 末尾那段），整圈彩色边框仍在。留着它的实际效果是
 * 左侧叠出两条并排的带子。
 *
 * **状态标记本身不在这份文件里钉**：`data-member-status` 由 `team-board-card.test.ts`
 * 连同三档状态一起守着，在这里再断言一遍杀不掉任何它杀不掉的变异（实测：删掉
 * `TeamBoard.tsx` 那个属性，红的是那份文件里的两条）。这份文件独占的判据只有两条
 * ——光晕挂在谁身上、以及它对读屏隐藏。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { emptyTranscript } from '@/features/conversation/model/transcript/transcript-model.js';
import {
  type GuiRow,
  type TranscriptState,
} from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';

afterEach(cleanup);

const IDLE = { sessionId: 's', workspaceId: 'w', phase: 'idle', pendingRequests: [] } as never;

function memberRow(name: string, status: string): GuiRow {
  return {
    id: `member-${name}`,
    kind: 'member',
    seq: 1,
    frozen: status !== 'running',
    name,
    preview: '在做的事',
    status,
    expert: 'researcher',
  } as GuiRow;
}

function board(rows: readonly GuiRow[]): TranscriptState {
  return { ...emptyTranscript(), rows: [...rows] };
}

function cardOf(name: string): Element | null {
  return document.querySelector(`[data-member-name="${name}"]`);
}

describe('运行中的成员卡带一层流转的光晕', () => {
  it('只有 running 那张挂光晕', () => {
    render(
      <TranscriptPane
        transcript={board([
          memberRow('跑着的', 'running'),
          memberRow('完事的', 'completed'),
          memberRow('砸了的', 'failed'),
        ])}
        session={IDLE}
      />,
    );

    expect(cardOf('跑着的')?.querySelector('[data-member-flow]')).not.toBeNull();
    expect(cardOf('完事的')?.querySelector('[data-member-flow]')).toBeNull();
    expect(cardOf('砸了的')?.querySelector('[data-member-flow]')).toBeNull();
  });

  /**
   * **它是装饰，不该被读屏念出来。** 名字与状态那两格已经说清了这张卡的一切，
   * 再念一遍两个空 span 只是噪音。
   */
  it('光晕对读屏隐藏', () => {
    render(<TranscriptPane transcript={board([memberRow('跑着的', 'running')])} session={IDLE} />);

    expect(cardOf('跑着的')?.querySelector('[data-member-flow]')?.getAttribute('aria-hidden')).toBe(
      'true',
    );
  });
});

/**
 * **那束光必须是转的。**
 *
 * 这一屏的动效返工了三次，前两次都栽在同一件事上：画出来的是一层**不动**的彩色雾，
 * 而这个组件唯一的要害是那束光在绕圈。不转的话它和「给卡片加一层彩色阴影」没有区别。
 *
 * 转这件事**有一个会安静失效的前提**：`conic-gradient(from var(--beam-angle), …)` 的
 * 起始角是一个自定义属性，而自定义属性默认不可动画——它在 CSS 里就是一段文本。只有
 * `@property` 把它注册成 `<angle>` 之后，`@keyframes` 才插得动中间值。**少了那条
 * `@property`，动画不报错、控制台不出声，每一帧直接跳到终值**，屏幕上是一束不动的光。
 * 删掉它的人不会看到任何东西变红，除非这里钉住。
 *
 * jsdom 不加载 CSS Module 的样式表、也不跑动画，所以这几条读源文件比对。**真判据仍是
 * 浏览器里量出来的那组数**：`--beam-angle` 的计算值五连读 248° → 282° → 312° → 346° →
 * 20°（约 1.92s 一圈，与 1.96s 的声明相符），同一张卡连拍六帧哈希全不同；亮暗两档都验过。
 */
describe('光束的动，钉在样式源文件上', () => {
  const css = readFileSync(
    path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../../../src/features/conversation/ui/activity/team-board.module.css',
    ),
    'utf8',
  ).replace(/\/\*[\s\S]*?\*\//gu, '');

  it('角度注册成了可动画的 <angle>', () => {
    const block = /@property\s+--beam-angle\s*\{([^}]*)\}/u.exec(css)?.[1] ?? '';

    expect({
      syntax: /syntax:\s*'<angle>'/u.test(block),
      // `inherits: true` 是三层共用同一束光的前提；false 的话只有 `.beam` 自己在转。
      inherits: /inherits:\s*true/u.test(block),
    }).toEqual({ syntax: true, inherits: true });
  });

  it('有一条把角度推到整圈的关键帧', () => {
    const block = /@keyframes\s+beam-spin\s*\{([\s\S]*?)\n\}/u.exec(css)?.[1] ?? '';

    expect(/--beam-angle:\s*360deg/u.test(block)).toBe(true);
  });

  it('三层都跟着同一个角度走，且每一处都带 fallback', () => {
    const readers = [...css.matchAll(/conic-gradient\(\s*from var\(--beam-angle[^)]*\)/gu)].map(
      (one) => one[0],
    );

    // 亮线 1（底）+ 亮线的 mask 2（标准与 -webkit 各一）+ 内壁的 mask 2 + 外溢 1。
    expect(readers.length).toBe(6);
    /*
     * **fallback 不是防御性写法，它决定不认 `@property` 的引擎上画出什么。**
     * 少了它，`.beamInner` 的 mask 与 opacity 一起作废，而它的九块彩色光斑本身
     * 不含 `var()`、照样有效——于是满卡铺开、盖住正文。有 `@property` 时这个
     * fallback 永远用不上，所以它不影响正常那一档的任何一帧。
     */
    expect(readers.every((one) => one.includes('0deg'))).toBe(true);
  });

  it('透明度那三处也带 fallback', () => {
    /*
     * **角度带了不等于都带了。** 「糊掉整张卡」是两件事一起造成的：mask 作废（角度）
     * 让遮罩没了，`opacity` 作废（透明度）让它从 0.42 跳回 1。上一版只钉了角度，
     * 删掉任何一处 `, 1` 用例照绿，而那一半正是"不打折地铺满"的来源。
     */
    const opacities = [...css.matchAll(/var\(--beam-opacity[^)]*\)/gu)].map((one) => one[0]);

    expect(opacities.length).toBe(3);
    expect(opacities.every((one) => one.includes(', 1'))).toBe(true);
  });

  it('减少动态效果那一档把角度钉死，而不是让它接着转', () => {
    const query = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));

    expect({
      // 停：三层与宿主的 animation 全部 none。
      stopped: (query.match(/animation:\s*none/gu) ?? []).length >= 2,
      // 但不撤：角度显式定在某个相位上，光仍然画得出来。
      pinned: /--beam-angle:\s*\d+deg/u.test(query),
    }).toEqual({ stopped: true, pinned: true });
  });
});
