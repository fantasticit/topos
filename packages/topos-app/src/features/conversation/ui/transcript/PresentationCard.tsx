import { Tag } from 'antd';
import { CircleNotch } from '@phosphor-icons/react';

import {
  ItemsBlock,
  hasUnsettledMark,
  type ItemsContext,
} from '@/features/conversation/ui/transcript/PresentationItems.js';
import { ProcessShell } from '@/features/conversation/ui/transcript/ProcessShell.js';
import processStyles from '@/features/conversation/ui/transcript/process-card.module.css';
import type {
  Presentation,
  PresentationBlock,
  PresentationChip,
} from '@/shared/lib/presentation.js';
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
}

/** 卡头那枚图标。`circle-notch` 是「还在跑」，随运动偏好旋转；插件停用后停转。 */
function CardIcon(props: { view: Presentation; stalled: boolean }) {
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
  return (
    <ProcessShell
      /*
       * 缺省仍让有正文的插件直接展示；需要渐进披露的生产者可以显式要求初始收起。
       * 展开控制继续由 `ProcessShell` 提供统一的按钮语义、键盘操作与焦点样式。
       */
      defaultOpen={view.initiallyExpanded ?? view.blocks.length > 0}
      expandable={view.blocks.length > 0}
      title={view.title}
      icon={<CardIcon view={view} stalled={stalled} />}
      {...(view.tag === undefined ? {} : { tag: view.tag })}
      {...(view.summary === undefined ? {} : { summary: view.summary })}
      {...(view.state === undefined ? {} : { state: view.state })}
      attrs={{
        'data-row': 'view',
        'data-tone': view.tone,
        // 降级后落到哪一枚必须看得见：不然"降级了"和"崩了"在外面长得一样。
        'data-presentation-icon': view.icon,
        'data-presentation-blocks': String(view.blocks.length),
        ...(targets === undefined ? {} : { 'data-dock-card-targets': targets }),
        ...(props.cardAnchor === undefined ? {} : { 'data-dock-target': props.cardAnchor }),
      }}
    >
      <div className={styles.blocks}>
        {view.blocks.map((block, index) => (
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
  return <ItemsBlock items={block.items} context={props.context} />;
}

/**
 * 一段正文。**缺省是纯文本**——插件要 markdown 得自己说。
 *
 * 纯文本那一档直接借过程卡的终端样式（等宽、可横滚、留白）：一截报告裸摆在正文流里
 * 时，它和模型说的话在视觉上没有分界。markdown 那一档走 app 自己那份渲染器
 * （不开原始 HTML），与模型正文同一条路，不新增一个渲染入口。
 */
function TextBlock(props: { text: string; format: 'markdown' | 'plain' | 'prose' }) {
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
