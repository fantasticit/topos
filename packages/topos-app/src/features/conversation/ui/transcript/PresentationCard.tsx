import { Tag, Typography } from 'antd';

import { ProcessShell } from '@/features/conversation/ui/transcript/ProcessShell.js';
import processStyles from '@/features/conversation/ui/transcript/process-card.module.css';
import type {
  Presentation,
  PresentationBlock,
  PresentationChip,
  PresentationItem,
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
export function PresentationCard(props: { view: Presentation }) {
  const view = props.view;
  return (
    <ProcessShell
      /*
       * 缺省仍让有正文的插件直接展示；需要渐进披露的生产者可以显式要求初始收起。
       * 展开控制继续由 `ProcessShell` 提供统一的按钮语义、键盘操作与焦点样式。
       */
      defaultOpen={view.initiallyExpanded ?? view.blocks.length > 0}
      expandable={view.blocks.length > 0}
      title={view.title}
      icon={<AgentIcon icon={view.icon} />}
      {...(view.tag === undefined ? {} : { tag: view.tag })}
      {...(view.summary === undefined ? {} : { summary: view.summary })}
      {...(view.state === undefined ? {} : { state: view.state })}
      attrs={{
        'data-row': 'view',
        'data-tone': view.tone,
        // 降级后落到哪一枚必须看得见：不然"降级了"和"崩了"在外面长得一样。
        'data-presentation-icon': view.icon,
        'data-presentation-blocks': String(view.blocks.length),
      }}
    >
      <div className={styles.blocks}>
        {view.blocks.map((block, index) => (
          <Block key={`${block.kind}-${String(index)}`} block={block} />
        ))}
      </div>
    </ProcessShell>
  );
}

function Block(props: { block: PresentationBlock }) {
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
  return (
    <div className={styles.items} data-presentation-block="items">
      {block.items.map((item, index) => (
        <Item key={`${item.label}-${String(index)}`} item={item} />
      ))}
    </div>
  );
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

function Item(props: { item: PresentationItem }) {
  const item = props.item;
  return (
    <div className={styles.item} data-presentation-item={item.label} data-tone={item.tone}>
      <span className={styles.itemLabel}>{item.label}</span>
      {item.tag === undefined ? null : (
        <Tag variant="filled" className={processStyles.taskTag ?? ''} data-tone={item.tone}>
          {item.tag}
        </Tag>
      )}
      {item.state === undefined ? null : (
        <Typography.Text type="secondary" className={styles.itemState ?? ''}>
          {item.state}
        </Typography.Text>
      )}
    </div>
  );
}
