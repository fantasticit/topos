import { Tag } from 'antd';
import type { ReactNode } from 'react';
import { LoaderCircle as CircleNotch } from '@topos/ui/icons.js';

import {
  ItemsBlock,
  hasUnsettledMark,
  type ItemsContext,
} from '@/features/conversation/ui/transcript/PresentationItems.js';
import { DerivedSessionLogEntry } from '@/features/conversation/ui/transcript/DerivedSessionLogView.js';
import { ProcessSteps } from '@topos/ui/shared/ui/ProcessSteps.js';
import { ProcessShell } from '@/features/conversation/ui/transcript/ProcessShell.js';
import processStyles from '@topos/ui/shared/ui/process-card.module.css';
import { seededIdentityOf } from '@/shared/lib/agent-identity.js';
import type {
  Presentation,
  PresentationBlock,
  PresentationChip,
  PresentationDerivedSession,
} from '@/shared/lib/presentation.js';
import { AgentAvatar } from '@/shared/ui/AgentAvatar.js';
import { AgentIcon } from '@/shared/ui/AgentIcon.js';
import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';
import styles from '@/shared/ui/presentation.module.css';

/**
 * **通用渲染器**：吃一份呈现描述，画出一张长得像这个应用的卡片。
 *
 * 它是 app 对"装进来的插件我不认识"这件事唯一的答复。此前那条路的终点是
 * `AppTranscript` 里的 `return null`——任何新类型的行在那里静默消失，屏幕上没有
 * 任何痕迹说它发生过。
 *
 * 三条设计约束，缺一条这张卡就不该存在：
 *
 *  1. **外壳复用 `ProcessShell`**。折叠、焦点环、hover、标签与状态的版式都已经定好了，
 *     另画一套只会让插件卡片看起来像嵌进来的一块别人的界面。
 *  2. **不跑外来 JS**。描述里没有回调、没有 URL、没有原始 HTML；这里也不 `eval`
 *     任何东西——DOM 结构完全由块的**种类**决定，而种类是四选一的闭集。
 *  3. **图标与色调只出档位名**。`AgentIcon` 与 `data-tone` 各自是闭集，认不出的在读取
 *     那一步就已经降级过了（`presentation.ts` → `agent-identity.ts`，降级只此一处定义）。
 */
/**
 * 卡片在转录里的处境（U6，design §23.9）。缺省即「是该插件最新那张卡、插件在用、没有锚点」——
 * 与接这一层之前逐字相同。
 */
export interface PresentationCardSituation {
  readonly focusHonored?: boolean | undefined;
  /** 所属插件已停用：`running` 停转，有未终结标记时卡底一行脚注。 */
  readonly ownerDisabled?: boolean | undefined;
  readonly anchorOf?: ((key: string) => string) | undefined;
  /** 整张卡自己的锚点（活动面板里带活动摘要的转录卡，点那一行滚到这张卡）。 */
  readonly cardAnchor?: string | undefined;
  /** 卡片所属插件（完整标识）：执行记录入口读派生会话时向宿主声明它。缺席即不摆那个入口。 */
  readonly ownerPluginId?: string | undefined;
}

/**
 * 卡头那枚图标。带身份章种子（U7 `avatar.seed`）时由平台从种子算头像与图标——与活动面板同一套
 * 身份算法，种子是不透明串、平台不认 Agent 名；`circle-notch` 是「还在跑」，随运动偏好旋转；
 * 插件停用后停转。
 */
function CardIcon(props: { view: Presentation; stalled: boolean }) {
  if (props.view.avatarSeed !== undefined) {
    return (
      <AgentAvatar
        fill
        agent={props.view.avatarIconSeed ?? props.view.avatarSeed}
        icon={seededIdentityOf(props.view.avatarSeed, props.view.avatarIconSeed).icon}
      />
    );
  }
  if (props.view.icon === 'circle-notch') {
    return (
      <CircleNotch
        size={14}
        aria-hidden="true"
        data-agent-icon="circle-notch"
        data-mark-motion={props.stalled ? 'still' : 'spin'}
        className={props.stalled ? undefined : (processStyles.spin ?? '')}
      />
    );
  }
  return <AgentIcon icon={props.view.icon} />;
}

/** 条目键 → 锚点的清单，挂在卡片外层不随折叠卸载（活动面板的卡级降级靠它）。 */
function cardTargetsOf(view: Presentation, anchorOf: ItemsContext['anchorOf']): string | undefined {
  if (anchorOf === undefined) {
    return undefined;
  }
  const keys = view.blocks.flatMap((block) =>
    block.kind === 'items'
      ? block.items.flatMap((item) => (item.key === undefined ? [] : [anchorOf(item.key)]))
      : [],
  );
  return keys.length === 0 ? undefined : JSON.stringify(keys);
}

export function PresentationCard(props: { view: Presentation } & PresentationCardSituation) {
  const view = props.view;
  const stalled = props.ownerDisabled === true;
  const context: ItemsContext = {
    focusHonored: props.focusHonored ?? true,
    stalled,
    anchorOf: props.anchorOf,
  };
  const targets = cardTargetsOf(view, props.anchorOf);
  const unsettled = view.blocks.some(
    (block) => block.kind === 'items' && hasUnsettledMark(block.items),
  );
  // 执行记录入口不进折叠区（收起时也在），也不算「有东西可展开」。
  const logs = view.blocks.filter(
    (block): block is PresentationDerivedSession => block.kind === 'derived-session',
  );
  const body = view.blocks.filter((block) => block.kind !== 'derived-session');
  const pinned = pinnedLogsOf(logs, props.ownerPluginId);
  const card = (
    <ProcessShell
      /*
       * 缺省仍让有正文的插件直接展示；需要渐进披露的生产者可以显式要求初始收起。
       * 展开控制继续由 `ProcessShell` 提供统一的按钮语义、键盘操作与焦点样式。
       */
      defaultOpen={view.initiallyExpanded ?? body.length > 0}
      expandable={body.length > 0}
      flush={view.surface === 'card'}
      title={view.title}
      icon={<CardIcon view={view} stalled={stalled} />}
      {...(view.tag === undefined ? {} : { tag: view.tag })}
      {...(view.summary === undefined ? {} : { summary: view.summary })}
      {...(view.state === undefined ? {} : { state: view.state })}
      {...(pinned === undefined ? {} : { pinned })}
      attrs={{
        'data-row': 'view',
        // 状态字的色调随闭集状态走（与过程卡同一套规则）；插件不能指定颜色。卡级状态在时听它，
        // 缺席才回落到活动摘要（S-APP-18）。
        'data-status': view.status ?? view.activity?.status,
        // 身份章种子在时色调随身份走（与头像同一套算法），否则取描述符的色调。
        'data-tone':
          view.avatarSeed === undefined
            ? view.tone
            : seededIdentityOf(view.avatarSeed, view.avatarIconSeed).tone,
        // 降级后落到哪一枚必须看得见：不然"降级了"和"崩了"在外面长得一样。
        'data-presentation-icon': view.icon,
        'data-presentation-blocks': String(body.length),
        ...(targets === undefined ? {} : { 'data-dock-card-targets': targets }),
        ...(props.cardAnchor === undefined ? {} : { 'data-dock-target': props.cardAnchor }),
      }}
    >
      <div className={styles.blocks}>
        {body.map((block, index) => (
          <Block key={`${block.kind}-${String(index)}`} block={block} context={context} />
        ))}
        {stalled && unsettled ? (
          <span className={styles.stalledNote} data-presentation-stalled="">
            所属插件已停用，以上为停用前的最后状态。
          </span>
        ) : null}
      </div>
    </ProcessShell>
  );
  /*
   * 卡面表面（`surface: 'card'`）：与插件界面里同一类实时卡同一套表面（卡面底色、一圈边、卡片圆角）——
   * 同一张卡运行中由插件界面画、收尾后回放由平台照描述符画，外观一致。
   */
  return view.surface === 'card' ? (
    <div className={styles.surfaceCard} data-presentation-surface="card">
      {card}
    </div>
  ) : (
    card
  );
}

/** 折叠区外那几个执行记录入口；不知道卡片归哪个插件时一个都不摆（宿主核对要它）。 */
function pinnedLogsOf(
  logs: readonly PresentationDerivedSession[],
  ownerPluginId: string | undefined,
): ReactNode | undefined {
  if (logs.length === 0 || ownerPluginId === undefined) {
    return undefined;
  }
  return logs.map((block) => (
    <DerivedSessionLogEntry key={block.sessionId} block={block} ownerPluginId={ownerPluginId} />
  ));
}

function Block(props: { block: PresentationBlock; context: ItemsContext }) {
  const block = props.block;
  if (block.kind === 'text') {
    return <TextBlock text={block.text} format={block.format} />;
  }
  if (block.kind === 'fields') {
    return (
      <dl className={styles.fields} data-presentation-block="fields">
        {block.fields.map((field) => (
          <div key={field.key} className={styles.field} data-presentation-field={field.key}>
            <dt>{field.key}</dt>
            <dd>{field.value}</dd>
          </div>
        ))}
      </dl>
    );
  }
  if (block.kind === 'chips') {
    return (
      <div className={styles.chips} data-presentation-block="chips">
        {block.chips.map((chip, index) => (
          <Chip key={`${chip.label}-${String(index)}`} chip={chip} />
        ))}
      </div>
    );
  }
  if (block.kind === 'items') {
    return <ItemsBlock items={block.items} context={props.context} />;
  }
  if (block.kind === 'steps') {
    // 封存的执行导轨：与插件卡片里实时那一份同一个组件（工具与思考是转录同一张过程卡）。
    return (
      <div className={styles.steps} data-presentation-block="steps">
        <ProcessSteps steps={block.steps} omitted={block.omitted} />
      </div>
    );
  }
  return null;
}

/**
 * 一段正文。**缺省是纯文本**——插件要 markdown 得自己说。
 *
 * 纯文本那一档直接借过程卡的终端样式（等宽、可横滚、留白）：一截报告裸摆在正文流里
 * 时，它和模型说的话在视觉上没有分界。markdown 那一档走 app 自己那份渲染器
 * （不开原始 HTML），与模型正文同一条路，不新增一个渲染入口。
 */
function TextBlock(props: { text: string; format: 'markdown' | 'plain' | 'prose' | 'callout' }) {
  if (props.format === 'callout') {
    // 一句必须被读到的说明：与过程卡的收场原因同一块样式（底 + 竖线，失败时换失败色）。
    return (
      <div
        className={processStyles.detailBody}
        data-presentation-block="text"
        data-process-detail="reason"
        data-selectable
      >
        {props.text}
      </div>
    );
  }
  if (props.format === 'markdown') {
    return (
      // 桌面壳整页禁选，这里是模型写出来的正文，得让用户抄得走。
      <div
        className={processStyles.detailBody}
        data-presentation-block="text"
        data-process-detail="markdown"
        data-md="true"
        data-selectable
      >
        <MarkdownBody text={props.text} live={false} />
      </div>
    );
  }
  if (props.format === 'prose') {
    return (
      <div
        className={processStyles.detailBody}
        data-presentation-block="text"
        data-process-detail="prose"
        data-selectable
      >
        {props.text}
      </div>
    );
  }
  return (
    <div
      className={processStyles.detailBody}
      data-presentation-block="text"
      data-process-detail="plain"
      data-selectable
    >
      {props.text}
    </div>
  );
}

function Chip(props: { chip: PresentationChip }) {
  return (
    <Tag
      variant="filled"
      className={processStyles.taskTag ?? ''}
      data-presentation-chip={props.chip.label}
      data-tone={props.chip.tone}
    >
      {props.chip.label}
    </Tag>
  );
}
