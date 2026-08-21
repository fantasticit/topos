import { Button, Card, Tooltip } from 'antd';
import { Blocks, Lock } from 'lucide-react';

import { toneOfName } from './agent-identity.js';
import { capabilityBlockLabelOf } from './capability-commands.js';
import type { CapabilityRow } from './live-state.js';
import grid from './app-panes.module.css';
import styles from './capability-pane.module.css';

/**
 * **能力块**那一组。与运行时装进来的内核级插件（`KernelPluginPane.tsx`）分开画。
 *
 * 这条裁决的前提换过一次：它原本挡的是**能力块 vs 沙箱插件**，第一条理由写的是
 * "同进程 vs 独立进程"。沙箱那一路整条退役之后（「只有一种插件」），两组同进程、
 * 同信任级——那一条连同"信任级不同"一起失效。**幸存下来的这两条各自单独就够**：
 *
 *  1. **那两下不是同一种动作。** 这里拨一下是一档**可逆**的偏好：下次运行生效
 *     （本轮的工具表与团章在 `createAgent` 那一刻就定死了，中途热插会让
 *     「模型可见即已记录」当场断掉——与 `teamAdmin.select` 那条既有裁决同源），
 *     拨错了拨回来就是。那边点一下是一次**不可逆**的授信：当场 `import`，
 *     而 ESM 没有卸载。摆成同一张表的两行，用户会用对待前者的随意去点后者。
 *  2. **可审计的对象只有那边有。** id、来源目录、内容摘要、它声明要注册的名字——
 *     那是用户点头的全部依据；能力块没有这样的东西（它就是 core 的一部分，
 *     没有来源也没有摘要）。合成一张表，要么给这边编一份它没有的材料，
 *     要么让那边的卡空掉一半。
 *
 * 顺带还有一条：**缺省的极性相反**——这边缺省全开，那边缺省不加载。
 */
export function CapabilityPane(props: {
  capabilities: readonly CapabilityRow[];
  onSetEnabled?: ((id: string, enabled: boolean) => void) | undefined;
}) {
  return (
    <section className={styles.group} data-capability-group="true" data-capability-scope="next-run">
      <div className={styles.grid}>
        {props.capabilities.map((block) => (
          <CapabilityCard
            key={block.id}
            block={block}
            {...(props.onSetEnabled === undefined ? {} : { onSetEnabled: props.onSetEnabled })}
          />
        ))}
      </div>
    </section>
  );
}

function CapabilityCard(props: {
  block: CapabilityRow;
  onSetEnabled?: ((id: string, enabled: boolean) => void) | undefined;
}) {
  const { block } = props;
  return (
    <Card
      className={grid.card ?? ''}
      data-connector-card="true"
      data-connector-kind="capability"
      data-capability={block.id}
      data-capability-package={block.packageName}
      data-capability-enabled={String(block.enabled)}
      {...(block.pinned === undefined ? {} : { 'data-capability-pinned': 'true' })}
      {...(block.lockedBy === undefined ? {} : { 'data-capability-locked-by': block.lockedBy })}
      {...(block.blockedBy === undefined ? {} : { 'data-capability-blocked-by': block.blockedBy })}
    >
      <div className={styles.card}>
        <header className={styles.head}>
          <span className={styles.icon} data-tone={toneOfName(block.id)} aria-hidden="true">
            <Blocks size={16} />
          </span>
          <span className={styles.title}>
            <span className={styles.name}>{capabilityBlockLabelOf(block.id)}</span>
            <span className={styles.id}>{block.packageName}</span>
          </span>
          <CapabilityBadge block={block} />
        </header>
        <CapabilityReason block={block} />
        <CapabilityActions
          block={block}
          {...(props.onSetEnabled === undefined ? {} : { onSetEnabled: props.onSetEnabled })}
        />
      </div>
    </Card>
  );
}

/** 两档：这一轮装着（绿）、这一轮不装（中性）。**没有第三档**——它不会"坏掉"。 */
function CapabilityBadge(props: { block: CapabilityRow }) {
  if (props.block.enabled) {
    return (
      <span className={styles.badge} data-tone="green">
        已装上
      </span>
    );
  }
  return (
    <span className={styles.badge} data-tone="slate">
      下轮不装
    </span>
  );
}

/**
 * **为什么这一行是现在这个样子。** 四种原因各说各的，一条都不许省：
 * 一个点不动的开关而没有理由，用户只会以为界面坏了。
 *
 * 第四条（`needsConfig`）与前三条问的不是同一件事：那三条答"这一格为什么拨不动 /
 * 为什么是关的"，它答"**拨到开了，为什么还是没生效**"。视觉这一块的工具由模型档案
 * 决定，因此它排在最前——一行写着"已启用"、模型手里却一件工具都没有，是这一页上
 * 最容易让人以为坏掉的状态。
 */
function CapabilityReason(props: { block: CapabilityRow }) {
  const { block } = props;
  if (block.needsConfig !== undefined) {
    return (
      <p className={styles.summary} data-capability-needs-config="true">
        已启用，但{block.needsConfig}
      </p>
    );
  }
  if (block.pinned !== undefined) {
    return <p className={styles.summary}>不可停用：{block.pinned}</p>;
  }
  if (block.lockedBy !== undefined) {
    return (
      <p className={styles.summary}>
        <Lock size={12} /> 这一档由环境变量 <code>{block.lockedBy}</code> 决定，界面改不了。
      </p>
    );
  }
  if (block.blockedBy !== undefined) {
    return (
      <p className={styles.summary}>
        它的地基 <code>{capabilityBlockLabelOf(block.blockedBy)}</code>{' '}
        关着，因此这一轮也不装；把地基开回来它就回来。
      </p>
    );
  }
  return <p className={styles.summary}>改动在下一次运行生效，这一轮的装配不会中途变。</p>;
}

/**
 * 开关。**三种情况下根本不摆**：钉死的、被环境变量锁住的、被地基带着关掉的。
 * 摆一个点了必然失败的开关，比不摆更糟——用户会以为是自己点错了。
 */
function CapabilityActions(props: {
  block: CapabilityRow;
  onSetEnabled?: ((id: string, enabled: boolean) => void) | undefined;
}) {
  const { block, onSetEnabled } = props;
  const fixed = block.pinned !== undefined || block.lockedBy !== undefined;
  if (onSetEnabled === undefined || fixed || block.blockedBy !== undefined) {
    return <div className={styles.actions} />;
  }
  return (
    <div className={styles.actions}>
      <Tooltip title={block.packageName}>
        <Button
          size="small"
          type={block.selfEnabled ? 'default' : 'primary'}
          data-capability-toggle={block.id}
          onClick={() => {
            onSetEnabled(block.id, !block.selfEnabled);
          }}
        >
          {block.selfEnabled ? '停用' : '启用'}
        </Button>
      </Tooltip>
    </div>
  );
}
