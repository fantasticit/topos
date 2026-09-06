/**
 * 依赖图**几何**的用例。
 *
 * ## 为什么单独一份，而不是并进面板那份
 *
 * `TeamDag.tsx` 拿「不量 DOM」当裁决写在文件头，理由是"量出来的那一版在 jsdom 里恒为
 * 0，于是连线这件事在用例里等于没测；算出来的坐标两边一致"。**那句话的前提是算出来
 * 之后真的有人断它**，而第一版没有：面板用例只断了 `data-dag-edge` 的值，那个值是从
 * `dependsOn` 直接拼的，与几何毫无关系。评审实测三个变异全绿：
 *
 *  1. `placeOf` 的 `x` 取负（整张图左右翻转）；
 *  2. `edgePathOf` 的两端对调（边反向）；
 *  3. `depth` 恒取 0（全挤一列）。
 *
 * 这份文件逐条钉住它们。**断的是数值不是像素外观**——几何是这块代码的输出，不是表现层。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  teamActivityViewOf,
  type TeamTaskNode,
} from '@/features/conversation/model/activity/team-activity-data.js';
import {
  COL_GAP,
  NODE_H,
  NODE_W,
  PANEL_CONTENT_WIDTH,
  PANEL_PADDING,
  PANEL_WIDTH,
  ROW_GAP,
  canvasSizeOf,
  edgePathOf,
  edgesOf,
  placeOf,
} from '@/features/conversation/model/activity/team-dag-geometry.js';
import type { SummonCard } from '@/features/skill-catalog/model/summon-catalog.js';
import type { WorkItemView } from '@topos/core/protocol';

const CARD: SummonCard = {
  kind: 'team',
  id: 'research-team',
  lead: 'chief-editor',
  members: ['chief-editor', 'researcher'],
  skills: [],
  source: 'package',
};

function item(overrides: Partial<WorkItemView> & { id: string }): WorkItemView {
  return {
    title: `工作项 ${overrides.id}`,
    status: 'pending',
    scope: 'session',
    assignee: 'topos.team.member',
    ...overrides,
  };
}

/** 派生层是列号的唯一来源，几何只消费它——因此夹具走真通路，不手搓 `depth`。 */
function tasksOf(tree: readonly WorkItemView[]): readonly TeamTaskNode[] {
  return teamActivityViewOf({ card: CARD, tree, unread: 0 }).tasks;
}

/** 一条链：w1 → w2（w2 依赖 w1），两列。 */
const CHAIN = tasksOf([
  item({ id: 'w1', assigneeRef: 'researcher' }),
  item({ id: 'w2', assigneeRef: 'researcher', dependsOn: ['w1'] }),
]);

function coordsOf(path: string): { x1: number; y1: number; x2: number; y2: number } {
  const numbers = path.match(/-?\d+(?:\.\d+)?/g) ?? [];
  const at = (index: number) => Number(numbers[index]);
  // `M x1 y1 C cx1 cy1, cx2 cy2, x2 y2` —— 头两个是起点，末两个是终点。
  return { x1: at(0), y1: at(1), x2: at(numbers.length - 2), y2: at(numbers.length - 1) };
}

describe('前置在左、后继在右', () => {
  /** 变异 ①（`x` 取负）与 ③（`depth` 恒 0）都落在这一条上。 */
  it('列号越大左缘越靠右，且严格递增', () => {
    const placed = placeOf(CHAIN);
    const xOf = (workId: string) => placed.find((one) => one.node.workId === workId)?.x;
    expect(xOf('w1')).toBe(0);
    expect(xOf('w2')).toBe(NODE_W + COL_GAP);
    expect(Number(xOf('w1'))).toBeLessThan(Number(xOf('w2')));
  });

  it('同一列里按树序往下排，不叠在一起', () => {
    const placed = placeOf(
      tasksOf([
        item({ id: 'w1', assigneeRef: 'researcher' }),
        item({ id: 'w2', assigneeRef: 'researcher' }),
      ]),
    );
    expect(placed.map((one) => one.x)).toEqual([0, 0]);
    expect(placed[0]?.y).toBe(0);
    expect(Number(placed[1]?.y)).toBeGreaterThan(Number(placed[0]?.y));
  });
});

describe('依赖边从前置的右缘出、进后继的左缘', () => {
  /** 变异 ②（两端对调）落在这一条上：对调之后起点会等于 `to` 的右缘。 */
  it('起点是前置的右缘，终点是后继的左缘', () => {
    const placed = placeOf(CHAIN);
    const [edge] = edgesOf(placed);
    expect(edge).not.toBeUndefined();
    const from = edge?.from;
    const to = edge?.to;
    expect(from?.node.workId).toBe('w1');
    expect(to?.node.workId).toBe('w2');
    const coords = coordsOf(edgePathOf(from!, to!));
    expect(coords.x1).toBe(Number(from?.x) + NODE_W);
    expect(coords.x2).toBe(Number(to?.x));
    expect(coords.y1).toBe(Number(from?.y) + NODE_H / 2);
    expect(coords.y2).toBe(Number(to?.y) + NODE_H / 2);
  });

  it('起点严格在终点左边——一条向右走的边', () => {
    const placed = placeOf(CHAIN);
    const [edge] = edgesOf(placed);
    const coords = coordsOf(edgePathOf(edge!.from, edge!.to));
    expect(coords.x1).toBeLessThan(coords.x2);
  });

  it('两端有一端不在图上时那条边不画', () => {
    const placed = placeOf(tasksOf([item({ id: 'w1', dependsOn: ['ghost'] })]));
    expect(edgesOf(placed)).toHaveLength(0);
  });
});

/**
 * 面板定宽 320（用户拍板）之后，**两列的依赖图必须落在内容区之内**。
 *
 * 上一版是 `NODE_W = 132` / `COL_GAP = 34` → 两列 298，而内容区 294：**溢出 4px**，
 * 每次打开都要横向拨一下。这一条钉住那个关系，不钉具体像素长什么样。
 */
describe('画布尺寸', () => {
  /**
   * **两个方向都要加上节点自己那一格**（复审 finding 4：上一版一个 `.height` 断言都
   * 没有）。去掉 `+ NODE_H` 的话，最后一行节点的连线在真浏览器里被 SVG 裁掉，而
   * 2377 条用例一条都不红。
   */
  it('高度是最后一行的顶 + 一个节点高', () => {
    const placed = placeOf(
      tasksOf([
        item({ id: 'w1', assigneeRef: 'researcher' }),
        item({ id: 'w2', assigneeRef: 'researcher' }),
      ]),
    );
    expect(canvasSizeOf(placed).height).toBe(NODE_H * 2 + ROW_GAP);
  });

  it('单行的图高度就是一个节点高', () => {
    expect(canvasSizeOf(placeOf(tasksOf([item({ id: 'w1' })]))).height).toBe(NODE_H);
  });

  /**
   * **空表回零，不是 `-Infinity`。** `TeamDag` 确实先判了空图，但这是个导出的纯函数
   * ——这条用例本身就在直接调它。`-Infinity` 传给 `width` / `height` 会让整块画布消失，
   * 而没有任何一处会报错。
   */
  it('空表回零，不回 -Infinity', () => {
    expect(canvasSizeOf([])).toEqual({ width: 0, height: 0 });
  });

  it('两列的图不横向溢出', () => {
    expect(canvasSizeOf(placeOf(CHAIN)).width).toBeLessThanOrEqual(PANEL_CONTENT_WIDTH);
  });

  /**
   * **下界：两列必须真的用掉内容区的大部分。**
   *
   * 只有上界的话，把 `NODE_W` 调小杀不死任何一条（边那几条断言用的是同一个常量，
   * 对尺寸是同义反复）——而缩窄节点的代价是标题全变成省略号，那正是节点上唯一的信息。
   * 0.85 这个系数是**主观下限**，如实说：它挡的是"缩掉一大截"，不是某个算得出来的
   * 正确值。`NODE_H` / `ROW_GAP` 的下界仍然没有钉，理由写在
   * `team-dag-geometry.ts` 的文件头。
   */
  it('两列也不该缩得只剩内容区的一小半', () => {
    expect(canvasSizeOf(placeOf(CHAIN)).width).toBeGreaterThan(PANEL_CONTENT_WIDTH * 0.85);
  });

  it('单列的图当然也不溢出', () => {
    const placed = placeOf(tasksOf([item({ id: 'w1' }), item({ id: 'w2' })]));
    expect(canvasSizeOf(placed).width).toBeLessThanOrEqual(PANEL_CONTENT_WIDTH);
  });

  /**
   * **面板那两个数在 CSS 里各有一份**，两处必须一致。改了 CSS 而没改常量的话，
   * 上面两条会拿一个过期的内容区去判"没溢出"——那正是这条要防的假绿。
   */
  it('常量与样式表里的定宽 / 内边距逐字对得上', () => {
    const css = readFileSync(
      path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        '../../../../../src/features/conversation/ui/activity/team-activity.module.css',
      ),
      'utf8',
    );
    const panel = css.slice(css.indexOf('.panel {'), css.indexOf('}', css.indexOf('.panel {')));
    expect(panel).toContain(`width: min(${PANEL_WIDTH}px,`);
    expect(panel).toContain(`padding: ${PANEL_PADDING}px;`);
  });
});
