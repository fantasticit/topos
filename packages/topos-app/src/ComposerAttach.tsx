import { useRef, useState } from 'react';
import { Button } from 'antd';
import { Paperclip } from 'lucide-react';

import { uploadAsMention, type UploadFile } from './attachments.js';
import type { Mention } from './mention.js';
import styles from './composer-plus.module.css';

/**
 * 上传附件那个按钮。
 *
 * 真正的文件选择器是一个**藏起来的 `input`**：原生控件长得各家不同，且没法跟输入框
 * 那一排圆钮对齐；点按钮转发给它是这件事唯一不打架的做法。
 *
 * **逐个上传、逐个插 chip**：一次选五份时，先传完的先出现比"全部转圈然后一起蹦出来"
 * 更像话；某一份失败也不该把其余四份一起拖掉。
 */
export function ComposerAttach(props: {
  upload: UploadFile;
  onAttached: (mention: Mention) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const take = async (files: FileList | null): Promise<void> => {
    if (files === null || files.length === 0) {
      return;
    }
    setBusy(true);
    try {
      for (const file of [...files]) {
        const mention = await uploadAsMention(file, props.upload);
        if (mention !== undefined) {
          props.onAttached(mention);
        }
      }
    } finally {
      setBusy(false);
      // 同一份文件连传两次要能触发第二次 change：不清值的话浏览器认为没变化。
      if (inputRef.current !== null) {
        inputRef.current.value = '';
      }
    }
  };

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        hidden
        data-composer-attach-input=""
        onChange={(event) => {
          void take(event.target.files);
        }}
      />
      <Button
        type="text"
        htmlType="button"
        shape="circle"
        disabled={busy}
        className={styles.trigger ?? ''}
        data-composer-attach=""
        aria-label="上传附件"
        icon={<Paperclip size={16} />}
        onClick={() => {
          inputRef.current?.click();
        }}
      />
    </>
  );
}
