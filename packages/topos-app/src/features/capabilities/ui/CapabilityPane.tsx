import { Button, Card, Select, Tooltip } from 'antd';
import { Blocks, Lock } from 'lucide-react';

import { capabilityBlockLabelOf } from '@/features/capabilities/model/capability-label.js';
import { groupedModelOptions, isListedModelCompatible } from '@/features/models/model/index.js';
import {
  type CapabilityModelBinding,
  type CapabilityRow,
} from '@/platform/host/contracts/capability-listings.js';
import { type ListedModel } from '@/platform/host/contracts/model-listings.js';
import grid from '@/shared/ui/panes.module.css';
import { toneOfName } from '../../../shared/lib/agent-identity.js';
import { BRAND_NAME } from '../../../shared/lib/brand.js';
import styles from './capability-pane.module.css';

/**
 * **能力块**那一组。与运行时装进来的内核级插件（`KernelPluginPane.tsx`）分开画。
 *
 * 这条裁决的前提换过一次：它原本挡的是**能力块 vs 沙箱插件**，第一条理由写的是
 * "同进程 vs 独立进程"。沙箱那一路整条退役之后（「只有一种插件」），两组同进程、
 * 同信任级——那一条连同"信任级不同"一起失效。**幸存下来的这两条各自单独就够**：
 *
 *  1. **那两下不是同一种动作。** 这里拨一下是一档**可逆**的偏好：一般在下次运行生效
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
  /**
   * 可选的模型档案。**卡片上那个下拉的候选就是它**，与「设置 → 模型」那一屏读的是
   * 同一份清单（`model.list`，不带密钥）。
   */
  models?: readonly ListedModel[] | undefined;
  /** 给一块能力指派（或取消指派）模型。**不给即只显示不给改**。 */
  onSetModel?: ((id: string, key: string, profileId: string | null) => void) | undefined;
}) {
  return (
    <section className={styles.group} data-capability-group="true" data-capability-scope="next-run">
      {/*
       * **组头**：这一组在屏幕上叫什么。
       *
       * 三处文案在把用户往这里指——`topos-host/src/summon.ts` 那道召唤闸、
       * 图像那两个包的端点失败提示。指路要指到界面上真有的那个位置
       * （`rules/user-facing-copy.md`），而在这之前这一组是个**一个标题字都没有**
       * 的 `<section>`：旁边的内核级插件那一组有组头，这一组没有，于是它读起来
       * 像是上一组的续篇，而三处指路指向的那四个字屏幕上根本不存在。
       *
       * 与 `KernelPluginPane` 的组头**同一个形状**（图标 + 名字 + 一句限定），
       * 不共用样式的理由与那两张卡不共用是同一条：那一组的重心是"它要什么权限"。
       */}
      <header className={styles.groupHead}>
        <span className={styles.groupIcon} aria-hidden="true">
          <Blocks size={14} />
        </span>
        <span className={styles.groupTitle} data-capability-group-title="true">
          内置插件
        </span>
        <span className={styles.groupHint}>
          随 {BRAND_NAME} 一同发布，缺省全部启用；多数更改在下一次运行时生效
        </span>
      </header>
      <div className={styles.grid}>
        {props.capabilities.map((block) => (
          <CapabilityCard
            key={block.id}
            block={block}
            models={props.models ?? []}
            {...(props.onSetEnabled === undefined ? {} : { onSetEnabled: props.onSetEnabled })}
            {...(props.onSetModel === undefined ? {} : { onSetModel: props.onSetModel })}
          />
        ))}
      </div>
    </section>
  );
}

function CapabilityCard(props: {
  block: CapabilityRow;
  models: readonly ListedModel[];
  onSetEnabled?: ((id: string, enabled: boolean) => void) | undefined;
  onSetModel?: ((id: string, key: string, profileId: string | null) => void) | undefined;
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
      data-capability-effect={capabilityEffectOf(block.id)}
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
        <CapabilityModels
          block={block}
          models={props.models}
          {...(props.onSetModel === undefined ? {} : { onSetModel: props.onSetModel })}
        />
        <CapabilityActions
          block={block}
          {...(props.onSetEnabled === undefined ? {} : { onSetEnabled: props.onSetEnabled })}
        />
      </div>
    </Card>
  );
}

/**
 * 两档：已启用（绿）、已停用（中性）。**没有第三档**——它不会"坏掉"。
 *
 * **措辞必须时态中性。** 这一栏的数据源是 `capability.list` → `capabilityStatesOf`，
 * 读的是**刚落盘的那份偏好**，而装配在下一次运行时才读同一份文档。因此它表达的是
 * 「设置成了什么」，不是「这一轮在跑什么」。
 *
 * 曾经写成「本轮已启用 / 本轮未启用」——用户点一下停用，徽章当场变成「本轮未启用」，
 * 而同一张卡下方那句摘要写着「本轮的装配不会中途改变」：**两句话互相否定，且徽章
 * 那句是假的**（当前运行仍然装着它）。时机由下方那句独家负责讲，徽章不掺和。
 */
function CapabilityBadge(props: { block: CapabilityRow }) {
  if (props.block.enabled) {
    return (
      <span className={styles.badge} data-tone="green">
        已启用
      </span>
    );
  }
  return (
    <span className={styles.badge} data-tone="slate">
      已停用
    </span>
  );
}

/**
 * **为什么这一行是现在这个样子。** 四种原因各说各的，一条都不许省：
 * 一个点不动的开关而没有理由，用户只会以为界面坏了。
 *
 * 第四条（`needsConfig`）与前三条问的不是同一件事：那三条答"这一格为什么拨不动 /
 * 为什么是关的"，它答"**拨到开了，为什么还是没生效**"。要模型的那几块由下面那栏
 * 下拉决定，因此它排在最前——一行写着"已启用"、模型手里却一件工具都没有，是这一页上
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
        <Lock size={12} /> 此项由环境变量 <code>{block.lockedBy}</code> 控制，无法在界面中更改。
      </p>
    );
  }
  if (block.blockedBy !== undefined) {
    return (
      <p className={styles.summary}>
        此项依赖「<code>{capabilityBlockLabelOf(block.blockedBy)}</code>
        」，而后者当前未启用，因此本轮不会装载。在本页启用「
        {capabilityBlockLabelOf(block.blockedBy)}」后，此项将随之恢复。
      </p>
    );
  }
  if (capabilityEffectOf(block.id) === 'immediate') {
    return <p className={styles.summary}>更改立即生效；停用时保留已有连接与投递记录。</p>;
  }
  return <p className={styles.summary}>更改将在下一次运行时生效，本轮的装配不会中途改变。</p>;
}

function capabilityEffectOf(id: string): 'immediate' | 'next-run' {
  return id === 'connectors' ? 'immediate' : 'next-run';
}

/**
 * **这一块要用哪个模型。**
 *
 * 这一栏就是「插件要用的模型，配置跟着插件走」那句话的落点。它从前在「设置 → 模型」
 * 那一屏上——每张模型档案卡右下角两枚图标（「设为视觉模型」「设为生图模型」）。
 * 那种画法把一条**指派**画成了档案的属性，后果有两层：设置页要认识每一块用模型的
 * 能力（再来一块就再加两枚图标），而用户要在两个页面之间来回。
 *
 * **一块能力声明了几个槽就摆几个下拉**，这里不认识「图像」这两个字——槽是宿主从
 * 插件包里读出来的（`capability.list` 的 `models`）。
 *
 * **没有槽的块整栏不出现**，不是摆一个空的：那一栏对它们没有任何意义。
 */
function CapabilityModels(props: {
  block: CapabilityRow;
  models: readonly ListedModel[];
  onSetModel?: ((id: string, key: string, profileId: string | null) => void) | undefined;
}) {
  const slots = props.block.models ?? [];
  if (slots.length === 0) {
    return null;
  }
  return (
    <div className={styles.models} data-capability-models={props.block.id}>
      {slots.map((slot) => (
        <ModelSlot
          key={slot.key}
          blockId={props.block.id}
          slot={slot}
          models={props.models}
          {...(props.onSetModel === undefined ? {} : { onSetModel: props.onSetModel })}
        />
      ))}
    </div>
  );
}

/**
 * 一格模型槽。
 *
 * **清得掉**（`allowClear`）：指派是一次授权——把图发给谁、由谁为一次生成计费——
 * 用户必须收得回。只能设不能取消的开关，用户第一次点下去就再也回不到"没配过"。
 *
 * **一个档案都没有时照样摆这个下拉，但摆得出为什么是空的**：空态那句话指向添加档案的
 * 地方。换成"干脆不摆"的话，用户在这张卡上看到的是一句"还差一件配置"和一片空白。
 */
function ModelSlot(props: {
  blockId: string;
  slot: CapabilityModelBinding;
  models: readonly ListedModel[];
  onSetModel?: ((id: string, key: string, profileId: string | null) => void) | undefined;
}) {
  const { slot, onSetModel } = props;
  const compatible = props.models.filter((model) =>
    isListedModelCompatible(model, slot.requirements),
  );
  const assigned = props.models.find((model) => model.id === slot.profileId);
  const incompatible =
    assigned !== undefined && !isListedModelCompatible(assigned, slot.requirements);
  const options = [
    ...groupedModelOptions(compatible),
    ...(incompatible
      ? [
          {
            label: '当前指派（不兼容）',
            options: [{ value: assigned.id, label: assigned.displayName, disabled: true }],
          },
        ]
      : []),
  ];
  return (
    <label className={styles.slot} data-capability-model-slot={slot.key}>
      <span className={styles.slotLabel}>{slot.label}</span>
      <Select
        size="small"
        allowClear
        disabled={onSetModel === undefined}
        placeholder="选择一个模型配置"
        notFoundContent={
          incompatible
            ? '当前指派与此功能不兼容。请清除指派，或在「设置 → 模型」中配置兼容模型。'
            : '尚无兼容的模型配置。请先在「设置 → 模型」中添加。'
        }
        data-capability-model-select={slot.key}
        data-capability-model-current={slot.profileId ?? ''}
        value={assigned?.id}
        options={options}
        onChange={(value: string | undefined) => {
          onSetModel?.(props.blockId, slot.key, value ?? null);
        }}
      />
      {incompatible ? (
        <span className={styles.slotHint} data-capability-model-incompatible="true">
          当前指派不再兼容此功能，请重新选择或清除。
        </span>
      ) : null}
      {slot.hint === undefined ? null : <span className={styles.slotHint}>{slot.hint}</span>}
    </label>
  );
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
    return null;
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
