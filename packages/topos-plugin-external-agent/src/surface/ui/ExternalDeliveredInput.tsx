import { useMemo, useState } from 'react';
import { Button } from '@topos/ui/controls.js';

import { cx } from '@topos/ui/shared/lib/cx.js';
import { MarkdownBody } from '@topos/ui/shared/ui/MarkdownBody.js';
import {
  messagePreview,
  parseDeliveredInput,
  type DeliveredMessage,
} from '../model/delivered-input.js';
import styles from './delivered-input.module.css';

/** 历史消息里那一格 `status` 的人话。缺省是"已完成"，因此缺省不摆标记。 */
const MESSAGE_STATUS: Readonly<Record<string, string>> = {
  failed: '未完成',
  cancelled: '已停止',
  interrupted: '已中断',
};

/**
 * **实际发送内容：分层，不是转储。**
 *
 * 本轮指令在最前，共享的历史按消息渲染（谁说的、什么状态、正文按 markdown 走），
 * 被长度限制丢掉的条数说人话。**原始请求体没删**，收进默认收起的次级折叠段——
 * 它是排障证据。
 */
export function ExternalDeliveredInput(props: { text: string }) {
  const input = useMemo(() => parseDeliveredInput(props.text), [props.text]);
  if (!input.structured) {
    return (
      <div className={styles.delivered} data-delivered-input="plain">
        <section className={styles.instruction} data-delivery-instruction>
          <h4>本轮指令</h4>
          <div className={styles.body}>
            <MarkdownBody text={input.instruction} live={false} />
          </div>
        </section>
        <p className={styles.notice}>本轮没有共享对话历史，发出的就是上面这段指令。</p>
      </div>
    );
  }
  return (
    <div className={styles.delivered} data-delivered-input="structured">
      <section className={styles.instruction} data-delivery-instruction>
        <h4>本轮指令</h4>
        <div className={styles.body}>
          <MarkdownBody text={input.instruction} live={false} />
        </div>
      </section>
      <div className={styles.historyHead}>
        <b>共享的对话历史</b>
        <span>{input.messages.length} 条</span>
        {input.omittedMessages > 0 ? (
          <span data-delivery-omitted={input.omittedMessages}>
            因长度限制，省略了 {input.omittedMessages} 条较早的消息
          </span>
        ) : null}
      </div>
      <ul className={styles.history}>
        {input.messages.map((message, position) => (
          <DeliveredMessageCard key={position} index={position} message={message} />
        ))}
      </ul>
      <p className={styles.notice}>
        {input.note === ''
          ? '历史仅供参考，外部程序只执行本轮指令；不包含外部程序未公开的内部上下文。'
          : input.note}
      </p>
      <details className={styles.raw} data-delivery-raw>
        <summary>原始请求体（排障用）</summary>
        <pre>{input.raw}</pre>
      </details>
    </div>
  );
}

function DeliveredMessageCard(props: { index: number; message: DeliveredMessage }) {
  const { message } = props;
  const [full, setFull] = useState(false);
  const preview = messagePreview(message.text);
  const shown = full ? message.text : preview.text;
  const status = message.status === undefined ? undefined : MESSAGE_STATUS[message.status];
  return (
    <li
      className={styles.message}
      data-delivery-message={props.index}
      data-message-role={message.role}
    >
      <div className={styles.messageHead}>
        <span className={styles.author}>{message.author}</span>
        {status === undefined ? null : (
          <span className={styles.tag} data-message-status={message.status}>
            {status}
          </span>
        )}
        {message.omittedCharacters === undefined ? null : (
          <span data-message-omitted={message.omittedCharacters}>
            正文过长，中间省略了 {message.omittedCharacters.toLocaleString()} 个字符
          </span>
        )}
      </div>
      {/*
       * **这是引用，不是这一屏的主角。**
       *
       * 这一段装的是"我们发出去的那份快照"，主角是上面的「本轮指令」。原样按正文尺寸
       * 渲染的后果实测是：一条消息里的 `##` 变成一个比区标题还大的二级标题，后面跟一张
       * 与真正对话正文同字号的表格——19 条这样的消息，引用把主角盖住了。
       * 因此整体降一档：字号、标题层级、表格密度都收，并给一个高度上限。
       */}
      <div className={styles.body} data-message-body={full ? 'full' : 'preview'}>
        <MarkdownBody text={shown} live={false} />
      </div>
      {preview.collapsed ? (
        <Button
          type="link"
          className={cx(styles.more)}
          data-delivery-expand={props.index}
          onClick={() => setFull((current) => !current)}
        >
          {full ? '收起' : `展开剩余 ${preview.hiddenCharacters.toLocaleString()} 个字符`}
        </Button>
      ) : null}
    </li>
  );
}
