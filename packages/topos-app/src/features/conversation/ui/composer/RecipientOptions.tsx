import { Button } from 'antd';
import { Plus } from '@phosphor-icons/react';
import { BRAND_NAME } from '@/shared/lib/brand.js';
import type { ComposerRecipient, ComposerRecipients } from '@/shared/lib/recipient.js';
import { cx } from '@/shared/lib/cx.js';
import { EXTERNAL_PROVIDER_ICONS } from '@/shared/ui/provider-brand-icons.js';
import brandMark from '@/assets/xiangwai-white-background-mark.png';
import styles from '@/shared/ui/picker.module.css';

/**
 * 一位执行者的**标识**。
 *
 * 从前这四行挂的是同一枚通用终端图标——`>_` 重复四遍，图标不承担任何区分，而这张表
 * 恰恰是"选谁来干"，区分是它唯一的工作。
 *
 * **品牌标志用裸槽，不垫 tone 底色**：面板里那套 24px 图标槽的底色是给单色图标
 * 用的，而品牌标志自带颜色，再垫一层就是两层色抢同一处。槽的外框尺寸没变，因此行的
 * 节奏与「文件」「专家」两组仍然对齐。这一条与 Agent 运行时配置页的做法一致
 * （那里的 `profileLogo` 同样是裸槽）。
 *
 * 图标资源与配置页共用一份（`provider-icons.ts`，来源与许可随应用分发），不另找一份
 * ——两份不同来源的品牌图会在同一个界面里并排出现，而没有人说得清为什么。
 */
function RecipientLogo(props: { provider: ComposerRecipient['provider'] }) {
  if (props.provider === undefined) {
    return (
      <span className={cx(styles.logo, styles.logoMark)}>
        <img alt="" src={brandMark} draggable={false} />
      </span>
    );
  }
  return (
    <span className={styles.logo} data-provider={props.provider}>
      <img alt="" src={EXTERNAL_PROVIDER_ICONS[props.provider]} draggable={false} />
    </span>
  );
}

/**
 * 「一行都不亮」的那个下标。
 *
 * 不用 `undefined`：`active` 是个下标，而下标的空值在这条链上一路要参与算术
 * （`fileActive - recipients.length`），换成可空值会让每一个消费点都多一次判空。
 */
const NO_ACTIVE_ROW = -1;

/** 内置那一位在右侧那一列说清自己是什么——它不依赖本机装没装，与外部几家不是一回事。 */
function summaryOf(option: ComposerRecipient): string | undefined {
  return option.id === '' ? '内置' : option.unavailableReason;
}

export function RecipientOptions(props: {
  options: readonly ComposerRecipient[];
  active: number;
  onHover: (index: number) => void;
  onPick: (option: ComposerRecipient) => void;
  port: ComposerRecipients | undefined;
}) {
  if (props.port === undefined) {
    return null;
  }
  return (
    <div className={styles.section}>
      <div className={styles.sectionLabel}>执行 Agent</div>
      {props.port.status === 'loading' ? (
        <div className={styles.notice} role="status">
          正在读取执行 Agent 列表…
        </div>
      ) : null}
      {props.port.status === 'failed' ? (
        <div className={styles.notice} role="alert">
          无法读取 Agent 运行时配置。请重试或打开 Agent 运行时配置。
          <Button type="link" onClick={props.port.onOpen}>
            重试
          </Button>
        </div>
      ) : null}
      {props.port.status === 'ready' && props.port.options.every((item) => item.id === '') ? (
        <div className={styles.notice}>
          {`还没有配置 Agent 运行时。配置好 Claude Code、Codex 或 Gemini CLI 之后，它们会出现在这里；${BRAND_NAME}始终可选。`}
        </div>
      ) : null}
      {props.options.map((option, index) => {
        const summary = summaryOf(option);
        return (
          <Button
            key={option.id}
            type="text"
            htmlType="button"
            role="option"
            disabled={option.unavailableReason !== undefined}
            aria-disabled={option.unavailableReason !== undefined}
            title={
              option.unavailableReason === undefined
                ? undefined
                : `${option.label}${option.unavailableReason}。请在 Agent 运行时配置中处理后重新检查。`
            }
            aria-selected={index === props.active}
            data-recipient-id={option.id}
            className={cx(styles.row, index === props.active && styles.rowActive)}
            onMouseEnter={() => props.onHover(index)}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => props.onPick(option)}
          >
            <RecipientLogo provider={option.provider} />
            <span className={styles.title}>{option.label}</span>
            {summary === undefined ? null : <span className={styles.summary}>{summary}</span>}
          </Button>
        );
      })}
      <div className={styles.sectionRule} />
      {/* 入口与列表同构：同一个图标列、同一条左边界。居中的裸按钮会读成"另一块东西"。 */}
      <Button
        type="text"
        htmlType="button"
        className={styles.linkRow ?? ''}
        /*
         * **指到这儿就把列表那条高亮撤下来。**
         *
         * 键盘高亮与鼠标指针是两套东西，却共用同一个下标。这个入口不在列表里、没有
         * 自己的下标，于是鼠标移过来时最后停留过的那一行会一直亮着——用户看到的是
         * 「我明明指着最底下那行，上面却有一条像是被 hover 了」。
         *
         * 撤成 `-1`：它不等于任何一行的下标，因此一行都不亮；而方向键走的是
         * `stepActive`，它把值夹回 `[0, count-1]`，所以从这里按 ↓ 会回到第一行。
         */
        onMouseEnter={() => props.onHover(NO_ACTIVE_ROW)}
        onClick={props.port.onConfigure}
      >
        <span className={cx(styles.logo, styles.logoPlus)}>
          <Plus size={15} aria-hidden="true" />
        </span>
        <span>配置 Agent 运行时</span>
      </Button>
    </div>
  );
}
