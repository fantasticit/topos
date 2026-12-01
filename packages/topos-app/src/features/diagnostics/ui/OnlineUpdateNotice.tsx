import { lazy, Suspense, useEffect, useState } from 'react';
import { Button } from '@topos/ui/controls.js';
import { X } from '@topos/ui/icons.js';
import appIcon from '@/assets/meyli/meyli-app-icon-128.png';
import type { OnlineUpdateState } from '../model/online-update.js';
import styles from './online-update-notice.module.css';

const UpdateDialog = lazy(() =>
  import('./OnlineUpdateDialog.js').then((module) => ({ default: module.OnlineUpdateDialog })),
);
export function updateNoticeVisible(state: OnlineUpdateState) {
  return (
    state.phase === 'ready' &&
    state.route === 'signed' &&
    state.candidate != null &&
    state.candidate.version !== state.dismissedVersion
  );
}
export function OnlineUpdateNotice({
  state,
  execute,
  hidden = false,
}: {
  state: OnlineUpdateState;
  execute: (action: string, enabled?: boolean) => Promise<void>;
  hidden?: boolean;
}) {
  const visible = !hidden && updateNoticeVisible(state);
  const [present, setPresent] = useState(visible);
  const [notes, setNotes] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (visible) {
      setPresent(true);
    } else if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setPresent(false);
    }
  }, [visible]);
  if (!present || !state.candidate) {
    return null;
  }
  const run = async (action: string) => {
    setBusy(true);
    try {
      await execute(action);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <section
        className={styles.card}
        data-update-notice
        data-leaving={!visible}
        inert={!visible}
        aria-label={`已更新到 ${state.candidate.version}`}
        onAnimationEnd={() => {
          if (!visible) {
            setPresent(false);
          }
        }}
      >
        <img src={appIcon} alt="" width={36} height={36} />
        <Button
          type="text"
          className={styles.close ?? ''}
          data-update-dismiss
          aria-label="关闭"
          disabled={busy}
          icon={<X size={16} />}
          onClick={(event) => {
            event.currentTarget
              .closest('nav')
              ?.querySelector<HTMLButtonElement>('[data-sidebar-settings]')
              ?.focus();
            void run('dismiss');
          }}
        />
        <strong>已更新到 {state.candidate.version}</strong>
        <p>重启以应用更新</p>
        <button
          data-update-notes
          type="button"
          className={styles.notes ?? ''}
          onClick={() => setNotes(true)}
        >
          查看更新公告
        </button>
        <Button
          data-update-install
          type="primary"
          block
          disabled={busy}
          onClick={() => void run('install')}
        >
          立即重启
        </Button>
      </section>
      {notes ? (
        <Suspense fallback={null}>
          <UpdateDialog state={state} execute={execute} onClose={() => setNotes(false)} />
        </Suspense>
      ) : null}
    </>
  );
}
