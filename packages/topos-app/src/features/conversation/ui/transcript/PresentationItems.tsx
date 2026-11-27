import { Tag, Tooltip, Typography } from 'antd';
import {
  Check,
  CircleDashed,
  LoaderCircle as CircleNotch,
  Ban as Prohibit,
  TriangleAlert as Warning,
  CircleAlert as WarningCircle,
  type LucideIcon as Icon,
} from '@topos/ui/icons.js';

import processStyles from '@topos/ui/shared/ui/process-card.module.css';
import type { AgentTone } from '@/shared/lib/agent-identity.js';
import { cx } from '@/shared/lib/cx.js';
import { mentionPlainText } from '@/shared/lib/mention.js';
import type { PresentationChip, PresentationItem } from '@/shared/lib/presentation.js';
import { MARK_DEFAULT_LABELS, type DisplayMark } from '@/shared/lib/presentation-activity.js';
import { MentionText } from '@/shared/ui/MentionText.js';
import styles from '@/shared/ui/presentation.module.css';

/**
 * 描述符条目块的渲染（U6 `mark`，design §23.9 S-APP-07）。
 *
 * **标记的唯一判据是 `mark` 一个值**：图形、色调、状态字颜色、标题是否淡化与读屏名都从
 * 下面这张表查得，插件不能给标记上色。条目自带的 `tone` 在有标记时只作用于标签，不画左侧
 * 色带；整块没有任何一条带标记时，版式与现状通用条目完全相同（含左侧色带）。
 */
interface MarkShape {
  readonly glyph: Icon;
  readonly tone: AgentTone;
  /** 标题与标记是否淡化（终结的那几档）。 */
  readonly faded: boolean;
}

const MARKS: Readonly<Record<DisplayMark, MarkShape>> = {
  done: { glyph: Check, tone: 'green', faded: true },
  running: { glyph: CircleNotch, tone: 'blue', faded: false },
  pending: { glyph: CircleDashed, tone: 'slate', faded: false },
  blocked: { glyph: Warning, tone: 'amber', faded: false },
  failed: { glyph: WarningCircle, tone: 'rose', faded: true },
  stopped: { glyph: Prohibit, tone: 'slate', faded: true },
};

/** 标记的色调（活动面板的状态徽章取同一张表）。认不出即中性档。 */
export function markToneOf(mark: DisplayMark | undefined): AgentTone {
  return mark === undefined ? 'slate' : MARKS[mark].tone;
}

/** 未终结的三档：插件停用后卡上还挂着它们，才需要那句「以上为停用前的最后状态」。 */
export const UNSETTLED_MARKS: ReadonlySet<DisplayMark> = new Set(['running', 'pending', 'blocked']);

export interface ItemsContext {
  /** 本卡是不是该插件最新的一张转录卡：只有它的焦点作数（design §23.9 第二轮裁决 3）。 */
  readonly focusHonored: boolean;
  /** 所属插件已停用：`running` 停止旋转（图形不变）。 */
  readonly stalled: boolean;
  /** 条目键 → 平台生成的导航锚点。 */
  readonly anchorOf?: ((key: string) => string) | undefined;
}

function Chip(props: { chip: PresentationChip; className: string }) {
  return (
    <Tag
      variant="filled"
      className={props.className}
      data-presentation-chip={props.chip.label}
      data-tone={props.chip.tone}
    >
      {props.chip.label}
    </Tag>
  );
}

/** 现状通用条目：左侧一截色带取条目自己的色调，标签与状态跟在标题后面。 */
function PlainItem(props: { item: PresentationItem }) {
  const item = props.item;
  return (
    <div className={styles.item} data-presentation-item={item.label} data-tone={item.tone}>
      <span className={styles.itemLabel}>{item.label}</span>
      {item.tags.map((tag, index) => (
        <Chip
          key={`${tag.label}-${String(index)}`}
          chip={tag}
          className={processStyles.taskTag ?? ''}
        />
      ))}
      {item.state === undefined ? null : (
        <Typography.Text type="secondary" className={styles.itemState ?? ''}>
          {item.state}
        </Typography.Text>
      )}
    </div>
  );
}

function MarkGlyph(props: { mark: DisplayMark | undefined; stalled: boolean; spoken: boolean }) {
  if (props.mark === undefined) {
    // 缺省态不摆标记，但整块已预留标记位：留一个同宽的空位让标题左缘对齐。
    return <span className={styles.markSlot} aria-hidden="true" />;
  }
  const Glyph = MARKS[props.mark].glyph;
  const spin = props.mark === 'running' && !props.stalled;
  return (
    <span
      className={styles.markSlot}
      data-mark-glyph={props.mark}
      data-mark-motion={spin ? 'spin' : 'still'}
    >
      <Glyph
        size={13}
        aria-hidden="true"
        className={spin ? (processStyles.spin ?? '') : undefined}
      />
      {props.spoken ? (
        <span className={styles.srOnly}>{MARK_DEFAULT_LABELS[props.mark]}</span>
      ) : null}
    </span>
  );
}

function MarkedItem(props: { item: PresentationItem; focused: boolean; context: ItemsContext }) {
  const { item, focused, context } = props;
  const shape = item.mark === undefined ? undefined : MARKS[item.mark];
  const anchor =
    item.key === undefined || context.anchorOf === undefined
      ? undefined
      : context.anchorOf(item.key);
  const title = mentionPlainText(item.label);
  return (
    <div
      className={cx(styles.markedItem, shape?.faded === true ? styles.markedFaded : undefined)}
      data-presentation-item={item.label}
      data-mark={item.mark ?? 'none'}
      data-tone={markToneOf(item.mark)}
      {...(anchor === undefined ? {} : { 'data-dock-target': anchor })}
      {...(focused ? { 'data-item-focus': 'true' } : {})}
    >
      <MarkGlyph mark={item.mark} stalled={context.stalled} spoken={item.state === undefined} />
      <Tooltip title={title} placement="topLeft" mouseEnterDelay={0.45}>
        <Typography.Text className={styles.markedTitle ?? ''} aria-label={title}>
          <MentionText text={item.label} />
        </Typography.Text>
      </Tooltip>
      {item.tags.length === 0 && item.state === undefined ? null : (
        <span className={styles.markedTrail}>
          {item.tags.map((tag, index) => (
            <Chip
              key={`${tag.label}-${String(index)}`}
              chip={tag}
              className={processStyles.taskTag ?? ''}
            />
          ))}
          {item.state === undefined ? null : (
            <Typography.Text type="secondary" className={styles.markedState ?? ''}>
              {item.state}
            </Typography.Text>
          )}
        </span>
      )}
    </div>
  );
}

/** 一块条目。只要有一条带标记就走标记版式，整块预留标记位。 */
export function ItemsBlock(props: { items: readonly PresentationItem[]; context: ItemsContext }) {
  const marked = props.items.some((item) => item.mark !== undefined);
  if (!marked) {
    return (
      <div className={styles.items} data-presentation-block="items">
        {props.items.map((item, index) => (
          <PlainItem key={`${item.label}-${String(index)}`} item={item} />
        ))}
      </div>
    );
  }
  // 同一插件同一时刻至多一项焦点：本卡作数时取文档序第一条，其余忽略。
  const focusIndex = props.context.focusHonored
    ? props.items.findIndex((item) => item.focused === true)
    : -1;
  return (
    <div className={styles.markedItems} data-presentation-block="items" data-items-marked="">
      {props.items.map((item, index) => (
        <MarkedItem
          key={`${item.label}-${String(index)}`}
          item={item}
          focused={index === focusIndex}
          context={props.context}
        />
      ))}
    </div>
  );
}

/** 卡上还有没终结的标记吗——插件停用脚注只在这时出现。 */
export function hasUnsettledMark(items: readonly PresentationItem[]): boolean {
  return items.some((item) => item.mark !== undefined && UNSETTLED_MARKS.has(item.mark));
}
