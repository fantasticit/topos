/**
 * 依赖图的**几何**：谁摆在哪儿、边怎么画。纯函数，与渲染分开。
 *
 * ## 分出来是因为「不量 DOM」这条裁决只有在它可测时才成立
 *
 * `TeamDag.tsx` 论证过为什么坐标要自己算而不是量 DOM：`getBoundingClientRect` 在
 * jsdom 里恒为 0，量出来的那一版**在用例里等于没测**，而算出来的坐标两边一致。
 *
 * 那句话有个前提：**算出来之后得真的有人断它**。第一版把坐标算在组件里，
 * 用例只断了 `data-dag-edge` 的值——而那个值是从 `dependsOn` 直接拼的，**与几何毫无
 * 关系**。评审列了三个改坏它照样绿的变异：`x` 取负（整张图左右翻转）、边的两端对调
 * （边反向）、`depth` 恒取 0（全挤一列）。三个都不该绿。
 *
 * 所以几何搬到这里，用例直接断这几个函数的输出：`placeOf` 的 x 随列号严格递增、
 * `edgePathOf` 从**前置的右缘**出、进**后继的左缘**。三个变异各自当场红。
 *
 * ## 哪几个方向**没有**被钉住（如实记，别读成"几何全被断住了"）
 *
 * 复审实测出来的三条，逐条说明为什么留着：
 *
 *  - **`NODE_W` / `NODE_H` 调小**：边那几条断言用的是同一个导出常量
 *    （`expect(coords.x1).toBe(from.x + NODE_W)`），对尺寸本身是**同义反复**。
 *    只有「两列不超过内容区」那条不等式钉住了**上界**。这一轮补了一条下界
 *    （两列必须用掉内容区的大部分），于是 `NODE_W` 两个方向都拦得住；
 *    **`NODE_H` 的下界仍然没有**——它是排版取舍（一行短号 + 至多两行标题装不装得下），
 *    不是能从别处算出来的正确性属性，硬编一个阈值只是把主观数字换个地方写。
 *  - **`ROW_GAP` 要小到 -46 才红**：同一列两个节点的 y 必须严格递增，而负的行距要
 *    小于 `-NODE_H` 才会让顺序翻过来。中间那一段（0 到 -46）画出来是节点相互重叠，
 *    用例看不出。同样属于排版取舍，没有钉。
 */
import type { TeamTaskNode } from '@/features/conversation/model/activity/team-activity-data.js';

/**
 * 面板定宽与内边距。**这两个数在 `team-activity.module.css` 里各有一份**，两处必须
 * 一致——由 `test/team-dag-geometry.test.ts` 直接读那份 CSS 比对，漂了当场红。
 *
 * 320 是定稿宽度（此前 420 实打实挤压对话区）。内容区因此只有
 * `320 - 12*2 - 1*2 = 294`px，而这正是下面那组节点尺寸的约束来源。
 */
export const PANEL_WIDTH = 320;
export const PANEL_PADDING = 12;
/** 内容区净宽：定宽减两侧内边距，再减两侧 1px 描边。 */
export const PANEL_CONTENT_WIDTH = PANEL_WIDTH - PANEL_PADDING * 2 - 2;

/**
 * 节点定尺与间距。**只有几何，没有颜色**（`rules/frontend-theming.md`）。
 *
 * **`NODE_W` 与 `COL_GAP` 由面板宽度倒推**：两列画布宽 `NODE_W * 2 + COL_GAP`，
 * 必须落在 {@link PANEL_CONTENT_WIDTH} 之内。上一版是 132 / 34 → 两列 298，
 * 而内容区 294——**刚好溢出 4px**，每次打开都要横向拨一下，那是最难受的那一档溢出。
 * 现在 120 / 28 → 两列 268。三列及以上照样滚，那是真的放不下，不是差几个像素。
 */
export const NODE_W = 120;
export const NODE_H = 46;
export const COL_GAP = 28;
export const ROW_GAP = 10;

export interface DagPlacement {
  readonly node: TeamTaskNode;
  /** 左缘。**列号越大越靠右**——「前置在左、后继在右」这句话在数值上就是这一条。 */
  readonly x: number;
  readonly y: number;
}

/**
 * 每个节点摆在哪儿。列 = `depth`（派生层算的最长路径），行 = 同一列里的出现顺序（树序）。
 *
 * 行号按树序而不是按"让连线最短"排：后者每来一项新工作项就可能把整张图重排一遍，
 * 而这张图是靠位置记住的。
 */
export function placeOf(tasks: readonly TeamTaskNode[]): readonly DagPlacement[] {
  const rows = new Map<number, number>();
  return tasks.map((node) => {
    const row = rows.get(node.depth) ?? 0;
    rows.set(node.depth, row + 1);
    return { node, x: node.depth * (NODE_W + COL_GAP), y: row * (NODE_H + ROW_GAP) };
  });
}

/**
 * 一条依赖边的路径。**从前置的右缘出、进后继的左缘**，中点对称的三次贝塞尔。
 *
 * 两端一旦对调，画出来的是一条从后继绕回前置的线——形状仍然是一条曲线，屏幕上看着
 * "有边"，方向却反了。因此用例断的是**起点等于 `from` 的右缘、终点等于 `to` 的左缘**，
 * 不是"有没有画出一条路径"。
 */
export function edgePathOf(from: DagPlacement, to: DagPlacement): string {
  const x1 = from.x + NODE_W;
  const y1 = from.y + NODE_H / 2;
  const x2 = to.x;
  const y2 = to.y + NODE_H / 2;
  const mid = (x1 + x2) / 2;
  return `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`;
}

export interface DagEdge {
  readonly from: DagPlacement;
  readonly to: DagPlacement;
}

/**
 * 画得出来的那些边。**只留两端都在图上的**——派生层已经把悬空前置滤掉了，
 * 这里再判一次是因为这个函数不该假设入参是那一份的输出。
 */
export function edgesOf(placed: readonly DagPlacement[]): readonly DagEdge[] {
  const byId = new Map(placed.map((one) => [one.node.workId, one]));
  return placed.flatMap((to) =>
    to.node.dependsOn.flatMap((fromId) => {
      const from = byId.get(fromId);
      return from === undefined ? [] : [{ from, to }];
    }),
  );
}

/**
 * 画布要多大。**两个方向都要加上节点自己那一格**——只取最大坐标的话，最后一列 / 最后
 * 一行的节点会被 SVG 裁掉半截，而屏幕上的表现是那几条连线断在半空。
 *
 * **空表返回零而不是 `-Infinity`。** `TeamDag` 确实先判了空图，但这是一个**导出的
 * 纯函数**——它不该假设调用方替它挡住了什么（这份文件自己的用例就在直接调它）。
 * `Math.max()` 无参回 `-Infinity`，那个值传给 `width` / `height` 属性会让整块画布
 * 消失，而没有任何一处会报错。
 */
export function canvasSizeOf(placed: readonly DagPlacement[]): {
  width: number;
  height: number;
} {
  if (placed.length === 0) {
    return { width: 0, height: 0 };
  }
  return {
    width: Math.max(...placed.map((one) => one.x)) + NODE_W,
    height: Math.max(...placed.map((one) => one.y)) + NODE_H,
  };
}
