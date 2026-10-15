import { Button, Switch, Tooltip } from 'antd';
import { Lock, Sliders } from '@phosphor-icons/react';
import { useRef, useState } from 'react';

import { type CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import { type ListedModel } from '@/platform/host/contracts/model-listings.js';
import { toneOfName } from '../../../shared/lib/agent-identity.js';
import { BRAND_NAME } from '../../../shared/lib/brand.js';
import type { ShownRejection } from '@/features/capabilities/model/command-rejection.js';
import { CapabilityModelDialog } from './CapabilityModelDialog.js';
import { CapabilityGlyph } from './capability-identity.js';
import styles from './capability-pane.module.css';
import rowAction from '@/shared/ui/row-action.module.css';
import { RejectedCommands } from './RejectedCommands.js';

type SetCapabilityEnabled = (pluginId: string, enabled: boolean) => void | Promise<void>;

/**
 * **能力块**那一组，界面上叫「内置插件」。
 *
 * 拨一下是一档**可逆**的偏好：一般在下次运行生效（本轮的工具表与团章在
 * `createAgent` 那一刻就定死了，中途热插会让「模型可见即已记录」当场断掉），
 * 拨错了拨回来就是。这一组的退役归 D1（design §23）。
 *
 * 提供方只在这一组有卡的被拒命令挂在对应卡内（design §23.6 S-PLUGIN-A2-04），
 * 位于说明之后、页脚动作之前。
 */
export function CapabilityPane(props: {
  capabilities: readonly CapabilityRow[];
  onSetEnabled?: SetCapabilityEnabled | undefined;
  /**
   * 可选的模型档案。配置弹窗的候选就是它，与「设置 → 模型」读取同一份清单
   * （`model.list`，不带密钥）。
   */
  models?: readonly ListedModel[] | undefined;
  /** 给一块能力指派（或取消指派）模型。**不给即只显示不给改**。 */
  onSetModel?:
    | ((pluginId: string, key: string, profileId: string | null) => boolean | Promise<boolean>)
    | undefined;
  /** 挂到各卡的被拒命令，键是包名。不给或没有条目即不画那一段。 */
  commandRejections?: ReadonlyMap<string, readonly ShownRejection[]> | undefined;
}) {
  const orderedCapabilities = orderedCapabilitiesOf(props.capabilities);
  return (
    <section className={styles.group} data-capability-group="true" data-capability-scope="next-run">
      {/*
       * **组头**：这一组在屏幕上叫什么。多处失败提示会把用户往这里指，指路要指到
       * 界面上真有的那个位置（`rules/user-facing-copy.md`）。
       */}
      <header className={styles.groupHead}>
        <span className={styles.groupTitle} data-capability-group-title="true">
          内置插件
        </span>
        <span className={styles.groupCount}>{props.capabilities.length}</span>
        <span className={styles.groupHint}>
          随 {BRAND_NAME} 一同发布，缺省全部启用；多数更改在下一次运行时生效
        </span>
      </header>
      {props.capabilities.length === 0 ? (
        <p className={styles.empty}>当前没有可管理的内置插件。</p>
      ) : (
        <div className={styles.list} role="list" data-capability-list="true">
          {orderedCapabilities.map((block) => (
            <CapabilityListRow
              key={block.id}
              block={block}
              capabilities={props.capabilities}
              models={props.models ?? []}
              rejections={props.commandRejections?.get(block.packageName) ?? []}
              {...(props.onSetEnabled === undefined ? {} : { onSetEnabled: props.onSetEnabled })}
              {...(props.onSetModel === undefined ? {} : { onSetModel: props.onSetModel })}
            />
          ))}
        </div>
      )}
    </section>
  );
}

/**
 * 先分可开关与固定启用，再在各段内把需要用户继续处理的配置缺口放在最前。
 * 这样固定启用但仍需配置的插件不会插进可开关项之间；同档只比较原始下标，
 * 插件清单仍然拥有自己的内部顺序，App 不另造一张插件表。
 */
function orderedCapabilitiesOf(capabilities: readonly CapabilityRow[]): CapabilityRow[] {
  return capabilities
    .map((block, index) => ({ block, index }))
    .sort(
      (left, right) =>
        capabilityOrderOf(left.block) - capabilityOrderOf(right.block) || left.index - right.index,
    )
    .map(({ block }) => block);
}

function capabilityOrderOf(block: CapabilityRow): number {
  const fixed =
    block.pinned !== undefined || block.requiredBy !== undefined || block.lockedBy !== undefined;
  if (!fixed) {
    return block.needsConfig === undefined ? 1 : 0;
  }
  return block.needsConfig === undefined ? 3 : 2;
}

function CapabilityListRow(props: {
  block: CapabilityRow;
  capabilities: readonly CapabilityRow[];
  models: readonly ListedModel[];
  rejections: readonly ShownRejection[];
  onSetEnabled?: SetCapabilityEnabled | undefined;
  onSetModel?:
    | ((pluginId: string, key: string, profileId: string | null) => boolean | Promise<boolean>)
    | undefined;
}) {
  const { block } = props;
  const [configuring, setConfiguring] = useState(false);
  const [dialogMounted, setDialogMounted] = useState(false);
  const configTrigger = useRef<HTMLButtonElement>(null);
  const showActions = props.onSetEnabled !== undefined && block.blockedBy === undefined;
  const openModelDialog = () => {
    setDialogMounted(true);
    setConfiguring(true);
  };
  return (
    <article
      className={styles.row}
      role="listitem"
      data-connector-card="true"
      data-connector-kind="capability"
      data-capability={block.id}
      data-capability-package={block.packageName}
      data-capability-enabled={String(block.enabled)}
      data-capability-effect={block.activation ?? 'next-run'}
      {...(block.pinned === undefined ? {} : { 'data-capability-pinned': 'true' })}
      {...(block.lockedBy === undefined ? {} : { 'data-capability-locked-by': block.lockedBy })}
      {...(block.blockedBy === undefined ? {} : { 'data-capability-blocked-by': block.blockedBy })}
      {...(block.requiredBy === undefined ? {} : { 'data-capability-required-by': 'true' })}
    >
      <span className={styles.icon} data-tone={toneOfName(block.id)} aria-hidden="true">
        <CapabilityGlyph icon={block.icon} />
      </span>
      <div className={styles.content}>
        <header className={styles.head}>
          <span className={styles.title}>
            {/* 只用清单显示名；包名是内部标识，只留在机器属性上（design §23.27 S-APP-29）。 */}
            <span className={styles.name}>{block.title ?? '未命名插件'}</span>
          </span>
        </header>
        <p className={styles.description}>{block.description ?? '扩展当前任务可以使用的能力。'}</p>
        <CapabilityReason block={block} capabilities={props.capabilities} />
        <RejectedCommands items={props.rejections} />
        <CapabilityModelSummary block={block} models={props.models} />
      </div>
      {showActions || (block.models?.length ?? 0) > 0 ? (
        <div className={styles.actions} data-capability-actions="true">
          <CapabilityEnableAction
            block={block}
            capabilities={props.capabilities}
            {...(props.onSetEnabled === undefined ? {} : { onSetEnabled: props.onSetEnabled })}
          />
          {(block.models?.length ?? 0) > 0 ? (
            <Button
              ref={configTrigger}
              className={rowAction.rowAction ?? ''}
              data-row-action="true"
              icon={<Sliders size={14} />}
              data-capability-model-config={block.id}
              onClick={openModelDialog}
            >
              {props.onSetModel === undefined ? '查看模型配置' : '配置模型'}
            </Button>
          ) : null}
        </div>
      ) : null}
      {dialogMounted ? (
        <CapabilityModelDialog
          open={configuring}
          block={block}
          models={props.models}
          onClose={() => setConfiguring(false)}
          afterClose={() => {
            setDialogMounted(false);
            configTrigger.current?.focus();
          }}
          {...(props.onSetModel === undefined ? {} : { onSetModel: props.onSetModel })}
        />
      ) : null}
    </article>
  );
}

/**
 * **为什么这一行是现在这个样子。** 四种原因各说各的，一条都不许省：
 * 一个点不动的开关而没有理由，用户只会以为界面坏了。
 *
 * 第四条（`needsConfig`）与前三条问的不是同一件事：那三条答"这一格为什么拨不动 /
 * 为什么是关的"，它答"**拨到开了，为什么还是没生效**"。要模型的那几块由下面那栏
 * 配置入口决定，因此它排在最前——一行写着"已启用"、模型手里却一件工具都没有，是这一页上
 * 最容易让人以为坏掉的状态。
 */
function CapabilityReason(props: { block: CapabilityRow; capabilities: readonly CapabilityRow[] }) {
  const { block } = props;
  if (block.needsConfig !== undefined) {
    return (
      <p className={styles.summary} data-capability-needs-config="true">
        已启用，但{block.needsConfig}
      </p>
    );
  }
  if (block.pinned !== undefined) {
    return <p className={styles.summary}>固定启用：{block.pinned}</p>;
  }
  if (block.requiredBy !== undefined) {
    return (
      <p className={styles.summary} data-capability-reason="required-by">
        {requiredByReasonOf(block, props.capabilities)}
      </p>
    );
  }
  if (block.lockedBy !== undefined) {
    return (
      <p className={styles.summary}>
        <Lock size={12} /> 此项由环境变量 <code>{block.lockedBy}</code> 控制，无法在界面中更改。
      </p>
    );
  }
  if (block.blockedBy !== undefined) {
    const dependency = props.capabilities.find((candidate) => candidate.id === block.blockedBy);
    const dependencyTitle = dependency?.title ?? dependency?.packageName ?? '所依赖的插件';
    return (
      <p className={styles.summary}>
        此项依赖「<code>{dependencyTitle}</code>
        」，而后者当前未启用，因此本轮不会装载。在本页启用「
        {dependencyTitle}」后，此项将随之恢复。
      </p>
    );
  }
  if (block.activation === 'immediate' && block.activationDescription !== undefined) {
    return <p className={styles.summary}>{block.activationDescription}</p>;
  }
  return null;
}

/**
 * 被必备插件依赖时的原因句（design §23.27）：说清状态、原因与用户能做什么，必备插件按开关表里的
 * 显示名称呼，不吐插件标识。
 */
function requiredByReasonOf(block: CapabilityRow, capabilities: readonly CapabilityRow[]): string {
  const names = (block.requiredBy ?? [])
    .map((id) => capabilities.find((candidate) => candidate.packageName === id)?.title)
    .filter((title): title is string => title !== undefined)
    .map((title) => `「${title}」`);
  const owners = names.length === 0 ? '必备插件' : `必备插件${names.join('、')}`;
  return `固定启用：${owners}运行时依赖此项，因此此项无法单独停用，会随其保持启用。`;
}

/**
 * **这一块要用哪个模型。**
 *
 * 这一栏就是「插件要用的模型，配置跟着插件走」那句话的落点。若把一条**指派**画成
 * 档案的属性，设置页就得认识每一块用模型的能力，用户也得在两个页面之间来回。
 *
 * 一块能力声明了几个槽，配置弹窗就摆几个选择器；这里不认识具体能力——槽是
 * 宿主从插件包里读出来的（`plugin.list` 启用栏的 `models`）。
 *
 * **没有槽的块整栏不出现**，不是摆一个空的：那一栏对它们没有任何意义。
 */
function CapabilityModelSummary(props: { block: CapabilityRow; models: readonly ListedModel[] }) {
  const slots = props.block.models ?? [];
  if (slots.length === 0) {
    return null;
  }
  const assigned = slots.flatMap((slot) => {
    const model = props.models.find((candidate) => candidate.id === slot.profileId);
    return model === undefined ? [] : [model.displayName];
  });
  return (
    <div
      className={styles.modelSummary}
      data-capability-models={props.block.id}
      data-capability-model-summary="true"
      data-model-count={String(slots.length)}
    >
      <span className={styles.modelSummaryText}>
        <small>{slots.length === 1 ? slots[0]?.label : '模型配置'}</small>
        <span>
          {slots.length === 1 && assigned.length === 1
            ? assigned[0]
            : `${assigned.length}/${slots.length} 已配置`}
        </span>
      </span>
    </div>
  );
}

/**
 * 开关。**三种情况下根本不摆**：钉死的、被环境变量锁住的、被地基带着关掉的。
 * 摆一个点了必然失败的开关，比不摆更糟——用户会以为是自己点错了。
 */
function CapabilityEnableAction(props: {
  block: CapabilityRow;
  capabilities: readonly CapabilityRow[];
  onSetEnabled?: SetCapabilityEnabled | undefined;
}) {
  const { block, onSetEnabled } = props;
  const [pending, setPending] = useState(false);
  const fixed =
    block.pinned !== undefined || block.requiredBy !== undefined || block.lockedBy !== undefined;
  if (onSetEnabled === undefined || block.blockedBy !== undefined) {
    return null;
  }
  if (fixed) {
    const pinnedLike = block.pinned !== undefined || block.requiredBy !== undefined;
    return (
      <Tooltip
        title={
          block.pinned ??
          (block.requiredBy === undefined
            ? `此项由环境变量 ${block.lockedBy ?? ''} 控制。`
            : requiredByReasonOf(block, props.capabilities))
        }
      >
        <span className={styles.fixed} tabIndex={0}>
          {pinnedLike ? '固定启用' : '由部署策略管理'}
        </span>
      </Tooltip>
    );
  }
  const actionLabel = `${block.selfEnabled ? '停用' : '启用'}「${block.title ?? '未命名插件'}」`;
  const controlLabel = `「${block.title ?? '未命名插件'}」启用状态`;
  const commit = async (enabled: boolean) => {
    if (pending) {
      return;
    }
    setPending(true);
    try {
      await onSetEnabled(block.packageName, enabled);
    } finally {
      setPending(false);
    }
  };
  return (
    <Tooltip title={actionLabel}>
      <span
        className={styles.toggleTarget}
        data-capability-toggle-target={block.id}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            void commit(!block.selfEnabled);
          }
        }}
      >
        <Switch
          size="small"
          checked={block.selfEnabled}
          disabled={pending}
          loading={pending}
          aria-label={controlLabel}
          data-capability-toggle={block.id}
          onChange={(enabled) => {
            void commit(enabled);
          }}
        />
      </span>
    </Tooltip>
  );
}
