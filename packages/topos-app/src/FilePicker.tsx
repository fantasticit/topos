import { useEffect, useRef } from 'react';
import { Button } from 'antd';
import { FileSearch, FileText } from 'lucide-react';

import type { ComposerFile } from './file-picker.js';
import { revealInView } from './slash-picker.js';
import { cx } from './cx.js';
import styles from './slash-picker.module.css';

export function FilePicker(props: {
  files: readonly ComposerFile[];
  active: number;
  canUpload: boolean;
  onHover: (index: number) => void;
  onPick: (file: ComposerFile) => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const panel = panelRef.current;
    const row = panel?.querySelector('[data-file-active="true"]');
    if (panel !== null && row instanceof HTMLElement) {
      revealInView(panel, row);
    }
  }, [props.active, props.files]);

  return (
    <div ref={panelRef} className={styles.panel} data-at-menu="true" role="listbox">
      {props.files.length === 0 ? (
        <div className={styles.pickerEmpty} data-file-picker-empty="true">
          <span className={styles.emptyIcon} data-tone="slate" aria-hidden="true">
            <FileSearch size={16} />
          </span>
          <strong>没有匹配的文件</strong>
          <span>
            {props.canUpload
              ? '继续输入文件名，或使用回形针上传新文件。'
              : '继续输入其他文件名，或切换到包含所需文件的工作区。'}
          </span>
        </div>
      ) : (
        <div className={styles.section} data-file-section="files">
          {props.files.map((file, index) => (
            <Button
              key={file.id}
              type="text"
              htmlType="button"
              block
              role="option"
              className={cx(styles.row, index === props.active && styles.rowActive)}
              aria-selected={index === props.active}
              data-file-id={file.id}
              {...(index === props.active ? { 'data-file-active': 'true' } : {})}
              icon={
                <span className={styles.icon} data-tone="cyan" aria-hidden="true">
                  <FileText size={14} />
                </span>
              }
              onMouseEnter={() => props.onHover(index)}
              onClick={() => props.onPick(file)}
            >
              <span className={styles.title}>{file.name}</span>
              {file.id === file.name ? null : <span className={styles.summary}>{file.id}</span>}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
