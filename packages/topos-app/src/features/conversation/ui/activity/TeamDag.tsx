/**
 * 工作项依赖图（`topos-team-orchestration` D7）：前置在左、后继在右，节点之间用曲线连。
 *
 * ## 坐标自己算，不量 DOM——而且**几何住在别的文件里**
 *
 * 节点是**定尺**的，列号由派生层给（`TeamTaskNode.depth`，最长路径且**成环时有限
 * 收敛**），行号是同一列里的出现顺序。于是每个节点的位置是一次纯计算，连线的两端
 * 也是——**不需要 `getBoundingClientRect`**。
 *
 * 这不只是省事：量 DOM 要等一次布局，而这块面板每来一帧工作项增量就重算一次；
 * 量出来的那一版在 jsdom 里恒为 0（`getBoundingClientRect` 是个返回全零的桩），
 * 于是连线这件事在用例里等于没测。算出来的坐标两边一致。
 *
 * **那句话的前提是"算出来之后真的有人断它"**，而第一版没有：坐标算在这个组件里，
 * 用例只断了 `data-dag-edge` 的值——那个值是从 `dependsOn` 直接拼的，与几何毫无关系
 * （评审实测：`x` 取负、边的两端对调、`depth` 恒取 0，三个变异全绿）。几何因此搬去
 * `team-dag-geometry.ts` 由用例直接断，这个文件只负责把结果摆出来。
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

import {
  teamChainOf,
  type TeamTaskNode,
} from '@/features/conversation/model/activity/team-activity-data.js';
import {
  NODE_H,
  NODE_W,
  canvasSizeOf,
  edgePathOf,
  edgesOf,
  placeOf,
  type DagPlacement,
} from '@/features/conversation/model/activity/team-dag-geometry.js';
import { TeamTaskChip } from '@/features/conversation/ui/activity/TeamTaskChip.js';
import styles from '@/features/conversation/ui/activity/team-activity.module.css';

function DagEdges(props: { placed: readonly DagPlacement[]; chain: ReadonlySet<string> }) {
  return (
    <>
      {edgesOf(props.placed).map(({ from, to }) => {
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
  onSelect: (workId: string, rowIds: readonly string[]) => void;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  if (props.tasks.length === 0) {
    return null;
  }
  const placed = placeOf(props.tasks);
  const active = props.selected ?? hovered;
  const chain = active === null ? new Set<string>() : teamChainOf(props.tasks, active);
  const { width, height } = canvasSizeOf(placed);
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
                onClick={() => props.onSelect(node.workId, node.anchorRowIds)}
              >
                <TeamTaskChip
                  code={node.code}
                  /*
                   * **原样传**：`TeamTaskChip` 自己已经分两档处理（`title` 属性收成
                   * 人话、可见标题走芯片）。在这里先碾平一次，block 布局下芯片就再也
                   * 画不出来了——传进去的已经没有可解析的记号。
                   */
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
