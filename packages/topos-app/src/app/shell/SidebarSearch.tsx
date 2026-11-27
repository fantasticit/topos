import { MagnifyingGlass, X } from '@phosphor-icons/react';
import { Button } from '@topos/ui/controls.js';
import { SearchField } from '@topos/ui/shared/ui/v6-controls.js';
import { useRef, useState } from 'react';
import styles from './sidebar-search.module.css';

/** 原位展开，不遮挡当前工作面；范围明确限于已加载任务。 */
export function SidebarSearch(props: {
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  if (!open) {
    return (
      <Button
        ref={trigger}
        type="text"
        icon={<MagnifyingGlass size={18} />}
        onClick={() => setOpen(true)}
      >
        搜索任务
      </Button>
    );
  }
  const close = () => {
    props.onChange('');
    setOpen(false);
    queueMicrotask(() => trigger.current?.focus());
  };
  return (
    <div
      className={styles.search}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          close();
        }
      }}
    >
      <SearchField
        label="搜索已加载任务"
        placeholder="搜索已加载任务"
        autoFocus
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
      />
      <Button type="text" icon={<X size={16} />} aria-label="关闭任务搜索" onClick={close} />
    </div>
  );
}
