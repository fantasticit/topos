import { useState } from 'react';
import { Button } from 'antd';
import { Check, Copy } from 'lucide-react';

import styles from './diagnostics-center.module.css';

/**
 * 一个运行标识，**摆成可复制的短芯片**。
 *
 * ## 为什么不全长摆出来
 *
 * `3fc345bf-4181-4242-8eb0-11a32e1fe342` 等宽摆出来占掉半行，而用户对它唯一的操作
 * 是「复制去报障」——没有人会照着 36 个字符读，也没有人靠它认人。屏幕上因此只留
 * 前 8 位；**完整值一个字符都没丢**，它在 `title`、在 `data-copy-run-id`、在剪贴板里。
 *
 * 短标识只用来**认**，不用来**引**：任何要拿它去问宿主的地方（`run.inspect`）
 * 走的都是原值，这一层碰都不碰。
 *
 * 用 antd `Button` 而不是手写原生按钮：本仓的 `chrome-button` 用例守着这一条，
 * 理由是 antd 6 在 hover 时用整条 `border:` shorthand，自己写的按钮一旦清边框宽度，
 * 盒模型会抖 1px。
 */
export function RunIdChip(props: { runId: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="text"
      size="small"
      className={styles.idChip ?? ''}
      data-copy-run-id={props.runId}
      title={props.runId}
      aria-label={`复制运行标识 ${props.runId}`}
      /*
       * 复制**必须有回响**：点完什么都不变的复制按钮，用户会连点三次然后仍然不确定
       * 剪贴板里有没有东西。图标换掉即可，不必再多一行字。
       */
      icon={copied ? <Check size={12} /> : <Copy size={12} />}
      iconPlacement="end"
      onClick={() => {
        void copyToClipboard(props.runId).then(setCopied);
      }}
    >
      <span className={styles.idText}>{shortIdOf(props.runId)}</span>
    </Button>
  );
}

/** 屏幕上留几位。UUID 的前 8 位在一份清单里足够把两次运行分开。 */
const SHORT_ID_LENGTH = 8;

function shortIdOf(runId: string): string {
  return runId.length <= SHORT_ID_LENGTH + 1 ? runId : `${runId.slice(0, SHORT_ID_LENGTH)}…`;
}

/**
 * 复制到剪贴板。
 *
 * **失败了就不摆那个对勾**：非安全上下文的 webview 里 `navigator.clipboard` 整个不在，
 * 而一个骗人的"已复制"会让用户带着空剪贴板去开工单。
 */
async function copyToClipboard(text: string): Promise<boolean> {
  const clipboard: Clipboard | undefined = navigator.clipboard;
  if (clipboard === undefined) {
    return false;
  }
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
