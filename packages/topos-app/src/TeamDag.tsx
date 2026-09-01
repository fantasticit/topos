/**
 * 工作项依赖图（`topos-team-orchestration` D7）：前置在左、后继在右，节点之间用曲线连。
 *
 * ## 坐标自己算，不量 DOM
 *
 * 节点是**定尺**的（`NODE_W` × `NODE_H`），列号由派生层给（`TeamTaskNode.depth`，
 * 最长路径且**成环时有限收敛**），行号是同一列里的出现顺序。于是每个节点的位置是一次
 * 纯计算，连线的两端也是——**不需要 `getBoundingClientRect`**。
 *
 * 这不只是省事：量 DOM 要等一次布局，而这块面板每来一帧工作项增量就重算一次；
 * 量出来的那一版在 jsdom 里恒为 0（`getBoundingClientRect` 是个返回全零的桩），
 * 于是连线这件事在用例里等于没测。算出来的坐标两边一致。
 *
 * ## 悬停高亮整条链，点击固定
 *
 * 高亮的是**整条依赖链**（全部前置的前置 + 全部后继的后继，`teamChainOf`），不是相邻
 * 一层——相邻一层答不了「动了这一项，还有哪些跟着动」。
 *
 * **点击固定的同时选中**：两个状态合成一个（`selected`）。分开存的话会出现"高亮固定在
 * A、详情卡却停在 B"这种屏幕上自相矛盾的一帧，而没有任何一处说得出为什么。
 */
import { Button } from 'antd';
import { useState } from 'react';

import { TeamTaskChip } from './TeamTaskChip.js';
import { teamChainOf, type TeamTaskNode } from './team-activity-data.js';
import styles from './team-activity.module.css';

/** 节点定尺与间距。**只有几何，没有颜色**（`rules/frontend-theming.md`）。 */
const NODE_W = 132;
const NODE_H = 46;
const COL_GAP = 34;
const ROW_GAP = 10;

interface Placed {
  readonly node: TeamTaskNode;
  readonly x: number;
  readonly y: number;
}

/**
 * 每个节点摆在哪儿。列 = `depth`，行 = 同一列里的出现顺序（树序）。
 *
 * 行号按树序而不是按"让连线最短"排：后者每来一项新工作项就可能把整张图重排一遍，
 * 而这张图是靠位置记住的。
 */
function placeOf(tasks: readonly TeamTaskNode[]): readonly Placed[] {
  const rows = new Map<number, number>();
  return tasks.map((node) => {
    const row = rows.get(node.depth) ?? 0;
    rows.set(node.depth, row + 1);
    return { node, x: node.depth * (NODE_W + COL_GAP), y: row * (NODE_H + ROW_GAP) };
  });
}

/** 一条依赖边的路径。**从前置的右缘出、进后继的左缘**，中点对称的三次贝塞尔。 */
function edgePathOf(from: Placed, to: Placed): string {
  const x1 = from.x + NODE_W;
  const y1 = from.y + NODE_H / 2;
  const x2 = to.x;
  const y2 = to.y + NODE_H / 2;
  const mid = (x1 + x2) / 2;
  return `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`;
}

function DagEdges(props: { placed: readonly Placed[]; chain: ReadonlySet<string> }) {
  const byId = new Map(props.placed.map((one) => [one.node.workId, one]));
  const edges = props.placed.flatMap((to) =>
    to.node.dependsOn.flatMap((fromId) => {
      const from = byId.get(fromId);
      return from === undefined ? [] : [{ from, to }];
    }),
  );
  return (
    <>
      {edges.map(({ from, to }) => {
        const lit = props.chain.has(from.node.workId) && props.chain.has(to.node.workId);
        return (
          <path
            key={`${from.node.workId}->${to.node.workId}`}
            className={styles.edge ?? ''}
            data-dag-edge={`${from.node.workId}->${to.node.workId}`}
            data-chain={lit ? 'on' : 'off'}
            d={edgePathOf(from, to)}
            fill="none"
          />
        );
      })}
    </>
  );
}

export function TeamDag(props: {
  tasks: readonly TeamTaskNode[];
  open: boolean;
  selected: string | null;
  onToggle: () => void;
  onSelect: (workId: string, rowId: string) => void;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  if (props.tasks.length === 0) {
    return null;
  }
  const placed = placeOf(props.tasks);
  const active = props.selected ?? hovered;
  const chain = active === null ? new Set<string>() : teamChainOf(props.tasks, active);
  const width = Math.max(...placed.map((one) => one.x)) + NODE_W;
  const height = Math.max(...placed.map((one) => one.y)) + NODE_H;
  return (
    <section className={styles.section ?? ''} data-team-dag="">
      <div className={styles.sectionHead ?? ''}>
        <span className={styles.sectionLabel ?? ''}>工作项依赖</span>
        <span className={styles.sectionNote ?? ''}>悬停高亮依赖链 · 点击固定</span>
        <Button
          type="text"
          size="small"
          className={styles.textButton ?? ''}
          data-dag-toggle=""
          onClick={props.onToggle}
        >
          {props.open ? '收起' : '展开'}
        </Button>
      </div>
      {props.open ? (
        <div className={styles.dagScroll ?? ''}>
          <div className={styles.dagCanvas ?? ''} style={{ width, height }}>
            <svg className={styles.dagEdges ?? ''} width={width} height={height} aria-hidden="true">
              <DagEdges placed={placed} chain={chain} />
            </svg>
            {placed.map(({ node, x, y }) => (
              <Button
                key={node.workId}
                type="text"
                className={styles.dagNode ?? ''}
                style={{ left: x, top: y, width: NODE_W, height: NODE_H }}
                data-dag-node={node.workId}
                data-task-phase={node.phase}
                data-tone={node.tone}
                data-chain={active !== null && chain.has(node.workId) ? 'on' : 'off'}
                data-selected={props.selected === node.workId ? 'true' : 'false'}
                onMouseEnter={() => setHovered(node.workId)}
                onMouseLeave={() => setHovered(null)}
                onFocus={() => setHovered(node.workId)}
                onBlur={() => setHovered(null)}
                onClick={() => props.onSelect(node.workId, node.anchorRowId)}
              >
                <TeamTaskChip
                  code={node.code}
                  title={node.title}
                  tone={node.tone}
                  phase={node.phase}
                  dot
                  layout="block"
                />
              </Button>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
