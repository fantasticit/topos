/**
 * 设置页的命令块（E7b / U15）：说明一行、等宽的命令、「复制命令」。复制写进剪贴板才换成对勾并播报
 * 「已复制」，按钮文字不变；写不进去不谎报（用户会带着空剪贴板去终端）。对勾停 1.6 秒后复原，同一条
 * 命令可以再复制。
 */
import { Check, Copy } from '@phosphor-icons/react';
import { Button } from '@topos/ui/controls.js';
import { useEffect, useState } from 'react';

import { COMMAND_LEADS, COPIED, COPY_COMMAND, type EngineCommand } from '../model/engine-view.js';
import styles from './engine-settings.module.css';

const COPIED_MS = 1600;

async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function EngineCommandBlock(props: { readonly kind: EngineCommand; readonly text: string }) {
  // 每次复制成功都是一个新对象：连点两次时计时从第二次重新起算。
  const [copied, setCopied] = useState<{ readonly at: number }>();
  useEffect(() => {
    if (copied === undefined) {
      return undefined;
    }
    const timer = setTimeout(() => setCopied(undefined), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <div className={styles.command} data-local-engine-command={props.kind}>
      <div className={styles.commandLead}>{COMMAND_LEADS[props.kind]}</div>
      <div className={styles.commandRow}>
        <code className={styles.commandText} data-local-engine-command-text="true">
          {props.text}
        </code>
        <Button
          type="text"
          data-local-engine-copy="true"
          data-copied={String(copied !== undefined)}
          icon={copied === undefined ? <Copy size={14} /> : <Check size={14} />}
          onClick={() => {
            void writeClipboard(props.text).then((ok) => {
              if (ok) {
                setCopied({ at: Date.now() });
              }
            });
          }}
        >
          {COPY_COMMAND}
        </Button>
      </div>
      <span className={styles.srOnly} role="status" aria-live="polite">
        {copied === undefined ? '' : COPIED}
      </span>
    </div>
  );
}
