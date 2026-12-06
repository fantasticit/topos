import { Button, Input } from 'antd';
import { useState } from 'react';

import { AppModal } from './AppOverlay.js';
import { DialogFooter } from './DialogFooter.js';
import styles from './pasted-text-block.module.css';

/**
 * 输入框里那枚折叠起来的长粘贴（U10）：一枚可聚焦的块，点开（或 `Enter`）查看与编辑，
 * × 移除。行数是唯一的摘要——原文已经在弹窗里，块上再摘一段只会让同一份内容出现两次。
 */
export function PastedTextBlock(props: {
  readonly text: string;
  readonly selected: boolean;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSave: (text: string) => void;
  readonly onRemove: () => void;
  readonly onExpand: (text: string) => void;
}) {
  const lines = props.text.split('\n').length;
  return (
    <span
      className={styles.block}
      contentEditable={false}
      data-pasted-text="true"
      data-pasted-lines={String(lines)}
      data-selected={props.selected ? 'true' : undefined}
    >
      <button
        type="button"
        className={styles.open}
        aria-label="查看与编辑粘贴的文本"
        onClick={() => props.onOpenChange(true)}
      >
        <span aria-hidden="true">≡</span>
        <span>粘贴的文本 · {lines} 行</span>
      </button>
      <button type="button" className={styles.remove} aria-label="移除" onClick={props.onRemove}>
        ×
      </button>
      {props.open ? (
        <PastedTextDialog
          text={props.text}
          onClose={() => props.onOpenChange(false)}
          onSave={(next) => {
            props.onSave(next);
            props.onOpenChange(false);
          }}
          onExpand={(next) => {
            props.onOpenChange(false);
            props.onExpand(next);
          }}
        />
      ) : null}
    </span>
  );
}

function PastedTextDialog(props: {
  readonly text: string;
  readonly onClose: () => void;
  readonly onSave: (text: string) => void;
  readonly onExpand: (text: string) => void;
}) {
  const [draft, setDraft] = useState(props.text);
  return (
    <AppModal open title="粘贴的文本" onCancel={props.onClose} footer={null} width={800}>
      <Input.TextArea
        className={styles.area ?? ''}
        value={draft}
        autoSize={{ minRows: 8, maxRows: 20 }}
        spellCheck={false}
        data-initial-focus
        onChange={(event) => setDraft(event.target.value)}
      />
      <DialogFooter>
        <Button type="text" className={styles.expand ?? ''} onClick={() => props.onExpand(draft)}>
          展开到输入框
        </Button>
        <Button onClick={props.onClose}>取消</Button>
        <Button type="primary" onClick={() => props.onSave(draft)}>
          保存
        </Button>
      </DialogFooter>
    </AppModal>
  );
}
