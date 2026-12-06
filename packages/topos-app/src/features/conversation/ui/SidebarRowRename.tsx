import { Input } from '@topos/ui/controls.js';
import { useRef, useState } from 'react';

import styles from '../../../shared/ui/sidebar.module.css';

/**
 * 侧栏任务行就地改名（U19）。
 *
 * `Enter` 保存、`Esc` 放弃并恢复原名、失焦保存；空名不保存（恢复原名）；名字没变不发请求。
 * 保存失败留在编辑态并在下面说一句（T114），用户可以改了再试或按 `Esc` 放弃。
 */
export function SidebarRowRename(props: {
  readonly title: string;
  readonly onSave: (title: string) => Promise<void>;
  readonly onDone: () => void;
}) {
  const [draft, setDraft] = useState(props.title);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  // 失焦与回车会在同一次保存里先后到达：只认第一次（用 ref，状态在同一轮事件里还是旧值）。
  const settled = useRef(false);
  const inFlight = useRef(false);
  const save = async () => {
    if (settled.current || inFlight.current) {
      return;
    }
    const next = draft.trim();
    if (next === '' || next === props.title.trim()) {
      settled.current = true;
      props.onDone();
      return;
    }
    inFlight.current = true;
    setSaving(true);
    try {
      await props.onSave(next);
      settled.current = true;
      props.onDone();
    } catch {
      setFailed(true);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };
  return (
    <div className={styles.renameRow} data-session-rename="true">
      <Input
        autoFocus
        size="small"
        value={draft}
        maxLength={200}
        // 保存中只读而不禁用：禁用会把焦点踢走、触发一次失焦保存。
        readOnly={saving}
        aria-busy={saving}
        status={failed ? 'error' : ''}
        aria-invalid={failed ? true : undefined}
        aria-describedby={failed ? 'session-rename-error' : undefined}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => {
          setDraft(event.currentTarget.value);
          setFailed(false);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void save();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            settled.current = true;
            props.onDone();
          }
        }}
        onBlur={() => void save()}
      />
      {failed ? (
        <p id="session-rename-error" className={styles.renameError} role="alert">
          名称未保存，请重试。
        </p>
      ) : null}
    </div>
  );
}
