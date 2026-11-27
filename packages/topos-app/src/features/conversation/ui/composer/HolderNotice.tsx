/**
 * 归属插件缺席 / 未就绪时输入区上方那张提示卡（S-APP-13a/b/c）。不可关闭；图形 + 文字，不只靠颜色。
 * 动作按 DOM 顺序在输入区之前可聚焦；输入区经 `aria-describedby` 指向这张卡的正文。
 */
import { Button } from '@topos/ui/controls.js';
import {
  CircleEllipsis as DotsThreeCircle,
  CircleAlert as WarningCircle,
} from '@topos/ui/icons.js';

import type { HolderGate } from '@/features/conversation/model/composer/holder-gate.js';
import styles from './holder-notice.module.css';

export interface HolderNoticeActions {
  readonly onOpenPlugins: () => void;
  readonly onNewTask: () => void;
  readonly onRetry: () => void;
}

function startingText(title: string | undefined) {
  return {
    title: title === undefined ? '处理此会话的插件正在启动' : `「${title}」正在启动`,
    body: '就绪后即可继续此会话，您可以先输入内容。',
  };
}

function failedText(title: string | undefined) {
  const name = title === undefined ? '处理此会话的插件' : `「${title}」`;
  return {
    title: `${name}未能启动，此会话暂时无法继续`,
    body: `插件在启动时出错，已输入的内容会保留。请重试；仍然失败时，打开「插件」页查看${name}的状态。`,
  };
}

function textOf(gate: Exclude<HolderGate, { kind: 'open' }>) {
  if (gate.kind === 'blocked') {
    return gate.notice;
  }
  return gate.kind === 'starting' ? startingText(gate.title) : failedText(gate.title);
}

export function HolderNotice(props: {
  readonly gate: HolderGate;
  readonly bodyId: string;
  readonly actions: HolderNoticeActions;
}) {
  const { gate, actions } = props;
  if (gate.kind === 'open') {
    return null;
  }
  const starting = gate.kind === 'starting';
  const text = textOf(gate);
  const tone = starting ? 'neutral' : 'warning';
  return (
    <div
      className={styles.notice}
      data-holder-notice={gate.kind}
      data-tone={tone}
      role={gate.kind === 'failed' ? 'alert' : 'status'}
    >
      <span className={styles.mark} aria-hidden="true">
        {starting ? <DotsThreeCircle size={18} /> : <WarningCircle size={18} />}
      </span>
      <div className={styles.text}>
        <strong className={styles.title}>{text.title}</strong>
        <span id={props.bodyId} className={styles.body}>
          {text.body}
        </span>
      </div>
      {starting ? null : (
        <div className={styles.actions}>
          {gate.kind === 'failed' ? (
            <Button
              type="primary"
              size="small"
              data-holder-action="retry"
              onClick={actions.onRetry}
            >
              重试
            </Button>
          ) : null}
          {gate.kind === 'blocked' && gate.notice.action === 'new-task' ? (
            <Button size="small" data-holder-action="new-task" onClick={actions.onNewTask}>
              新建任务
            </Button>
          ) : (
            <Button size="small" data-holder-action="plugins" onClick={actions.onOpenPlugins}>
              前往「插件」页
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
