import { useEffect, useRef } from 'react';
import { Button } from 'antd';
import { Search, AtSign } from 'lucide-react';

import type { MentionChoice } from './ui-mention-sources.js';
import { revealInView } from './slash-picker.js';
import { cx } from './cx.js';
import styles from './slash-picker.module.css';

export function MentionPicker(props: {
  items: readonly MentionChoice[];
  active: number;
  onHover: (index: number) => void;
  onPick: (file: MentionChoice) => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const panel = panelRef.current;
    const row = panel?.querySelector('[data-file-active="true"]');
    if (panel !== null && row instanceof HTMLElement) {
      revealInView(panel, row);
    }
  }, [props.active, props.items]);

  return (
    <div ref={panelRef} className={styles.panel} data-at-menu="true" role="listbox">
      {props.items.length === 0 ? (
        <div className={styles.pickerEmpty} data-file-picker-empty="true">
          <span className={styles.emptyIcon} data-tone="slate" aria-hidden="true">
            <Search size={16} />
          </span>
          <strong>没有匹配的引用</strong>
          <span>请输入其他关键词，或切换到包含所需资源的工作区。</span>
        </div>
      ) : (
        <div className={styles.section} data-file-section="files">
          {props.items.map((file, index) => (
            <Button
              key={`${file.kind}:${file.id}`}
              type="text"
              htmlType="button"
              block
              role="option"
              className={cx(styles.row, index === props.active && styles.rowActive)}
              aria-selected={index === props.active}
              data-file-id={file.id}
              data-mention-source={file.kind}
              {...(index === props.active ? { 'data-file-active': 'true' } : {})}
              icon={
                <span className={styles.icon} data-tone="cyan" aria-hidden="true">
                  <AtSign size={14} />
                </span>
              }
              onMouseEnter={() => props.onHover(index)}
              onClick={() => props.onPick(file)}
            >
              <span className={styles.title}>{file.label}</span>
              {file.id === file.label ? null : <span className={styles.summary}>{file.id}</span>}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
