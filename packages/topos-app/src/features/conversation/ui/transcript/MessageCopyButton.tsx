import { MessageSpeechAction } from '@topos/ui/shared/ui/MessageSpeechAction.js';
import { MessagesSquare, Check, Copy, TriangleAlert } from '@topos/ui/icons.js';
import { useTaskRuntime } from '../tasks/TaskRuntime.js';
import { MessageHistoryActions } from './MessageHistoryActions.js';
import { Button } from '@topos/ui/controls.js';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import styles from '@/features/conversation/ui/transcript/app-transcript.module.css';
import { copyToClipboard } from '@/shared/lib/clipboard.js';

/** 对勾停多久。够看清，又短到下一次点击时按钮已经回到"可以点"的样子。 */
export const COPIED_MS = 1600;

/**
 * 转录里那颗复制按钮——**两侧共用一颗**。
 *
 * ## 为什么把它抽出来
 *
 * 助手那一侧原先是自己手写的一颗：`navigator.clipboard?.writeText(text)`，不 await、
 * 不看结果、不改任何状态。于是它**只有「点击前」一种样子**——点下去屏幕上什么都不变，
 * 用户唯一能做的是再点一次，然后还是不确定。更糟的是那行写法绕开了
 * `copyToClipboard`：非安全上下文的 webview 里 `navigator.clipboard` 整个不在，
 * 那一下是**静默失败**，而按钮看起来和成功时一模一样。
 *
 * 用户那一侧早就做对了（三态齐全、失败不谎报、乱序决议只认最后一次）。两侧各写一份的
 * 下场已经发生过一次，所以不再写第二份：逻辑只此一处，两侧的差别只剩交出去的文本
 * （用户那一侧要先归一成输入框文法）与无障碍名字。
 *
 * ## 三态
 *
 * - **点击前**：复制图标，辅助色。
 * - **过渡中**：按下由材质那一层的受触发光与形变负责（`ui-material.css`），
 *   写剪贴板本身是个 promise，通常一帧之内就落地，没有值得单独画的中间态。
 * - **详情**：图标换成对勾（**换形状**，绿色只是第三重冗余），`data-copied` 翻成
 *   `true`，无障碍名字同步改写。1.6 秒后自己翻回去——同一句话会被复制第二次、第三次，
 *   一颗永远停在对勾上的按钮答不出"这一次点到底生效了没有"。
 *
 * **写进去了才摆那个对勾。** 一个骗人的"已复制"比没有回响更糟：用户会带着空剪贴板
 * 去粘贴，而屏幕上没有任何一处说得出为什么。
 */
export function MessageCopyButton(props: {
  /**
   * 要复制的正文。**可以给一个函数，点下去时才取**：助手那一侧要把整轮的几段正文拼起来，
   * 而这颗按钮随每一帧重渲——只为一次可能永远不会发生的点击，每帧拼一遍全文是白做。
   */
  readonly text: string | (() => string);
  readonly label: string;
  readonly copiedLabel: string;
  /** 这一侧自己的钉子（`data-copy-row` / `data-copy-user-message`），原样铺到按钮上。 */
  readonly marker: Readonly<Record<string, string>>;
}): ReactNode {
  /*
   * **每次复制都是一个新对象，不是一个布尔值。**
   *
   * 布尔值的写法在"连点两次"上是坏的：第二次写进去的 `true` 与当前值相等，React 直接
   * 跳过重渲染，下面这个 effect 的依赖也就没变、不会重跑——于是第一次点击起的那个
   * 1.6 秒定时器仍在走，用户第二次点完可能只看见对勾闪一下就没了。新对象每次都不等，
   * 计时从第二次点击重新起算。
   */
  const runtime = useTaskRuntime();
  const [copy, setCopy] = useState<{ readonly ok: boolean }>();
  const attempts = useRef(0);
  useEffect(() => {
    if (copy?.ok !== true) {
      return undefined;
    }
    const timer = setTimeout(() => setCopy(undefined), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copy]);
  return (
    <>
      <Button
        type="text"
        {...props.marker}
        data-copied={String(copy?.ok === true)}
        /*
         * 读屏用户得不到图标那一格，所以**成功与否写在名字里**：只换形状与颜色的话，
         * 他按下去之后听到的和什么都没发生时一模一样，而这颗按钮的全部降级语义
         *（写进去了才认）恰恰在那一格上。
         */
        aria-label={copy?.ok === true ? props.copiedLabel : props.label}
        title={copy?.ok === false ? '未能复制，请重试' : undefined}
        icon={<CopyResult ok={copy?.ok} />}
        onClick={() => {
          /*
           * **只认最后一次点击的结果。** 写剪贴板是个 promise，连点两次时谁先决议由平台
           * 说了算；不记这个序号的话，先点那一次的结果后到就会盖掉后点那一次——屏幕上
           * 表现为"刚点完的这一下没生效"，而两次点的是同一颗按钮、同一段话。
           */
          attempts.current += 1;
          const attempt = attempts.current;
          void copyToClipboard(typeof props.text === 'function' ? props.text() : props.text).then(
            (ok) => {
              if (attempts.current === attempt) {
                setCopy({ ok });
              }
            },
          );
        }}
      />
      {'data-copy-row' in props.marker ? (
        <>
          <Button
            type="text"
            aria-label="评论"
            icon={<MessagesSquare size={14} />}
            onClick={() => {
              const body = typeof props.text === 'function' ? props.text() : props.text;
              runtime.prefill(`> ${body.replace(/\n/gu, '\n> ')}\n\n`);
            }}
          />
          <MessageSpeechAction text={props.text} />
        </>
      ) : null}
      {'data-copy-row' in props.marker || 'data-copy-user-message' in props.marker ? (
        <MessageHistoryActions
          role={'data-copy-user-message' in props.marker ? 'user' : 'assistant'}
        />
      ) : null}
      <span className={styles.copyStatus} role="status">
        {copy === undefined ? null : (
          <span key={attempts.current}>{copy.ok ? props.copiedLabel : '未能复制，请重试。'}</span>
        )}
      </span>
    </>
  );
}

function CopyResult(props: { readonly ok: boolean | undefined }) {
  if (props.ok === true) {
    return <Check size={14} className={styles.copiedIcon} />;
  }
  return props.ok === false ? <TriangleAlert size={14} /> : <Copy size={14} />;
}
