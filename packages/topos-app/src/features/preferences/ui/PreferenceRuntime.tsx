import type { PreferenceAction } from '../model/preferences-state.js';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ActionButton } from '@topos/ui/v6.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { AppearanceSnapshot } from '../model/preferences-state.js';
import { loadAppShortcuts } from '../data/shortcut-storage.js';
import { migrateDesktopBindings } from '../data/desktop-shortcuts.js';
import { backgroundResourceOf, type BackgroundResource } from '../model/background-resource.js';
import { useDesktopPrivacy } from '../application/use-desktop-privacy.js';
import { BackgroundMedia } from './BackgroundMedia.js';
import styles from './preferences-v6.module.css';

export function PreferenceRuntime(props: {
  bridge: HostBridge | undefined;
  appearance: AppearanceSnapshot;
  dispatch: (action: PreferenceAction) => void;
  onNew: () => void;
}) {
  const { bridge } = props;
  const [background, setBackground] = useState<BackgroundResource | null>(null);
  const [error, setError] = useState('');
  const [playbackError, setPlaybackError] = useState('');
  const privacy = useDesktopPrivacy(bridge);
  const layer = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const booted = useRef(false);
  useEffect(() => {
    if (!bridge) {
      return undefined;
    }
    let active = true;
    let revision = 0;
    const read = () => {
      const current = ++revision;
      void bridge
        .call('desktop.background.read')
        .then((result) => {
          if (active && current === revision) {
            const resource = backgroundResourceOf(result);
            setBackground(resource);
            setError(resource?.notice ?? '');
          }
        })
        .catch(() => {
          if (active && current === revision) {
            setBackground(null);
            setError('背景暂时无法读取，已使用当前主题底色。请重新选择背景后重试。');
          }
        });
    };
    read();
    const unsubscribe = bridge.subscribe((event) => {
      if (event.type === 'desktop') {
        read();
      }
    });
    if (!booted.current) {
      void migrateDesktopBindings(
        (method, params) => bridge.call(method, params),
        loadAppShortcuts(),
      )
        .then((bindings) => {
          if (active) {
            booted.current = true;
            latest.current.dispatch({ type: 'app-shortcuts', shortcuts: bindings });
          }
        })
        .catch(() => {
          if (active) {
            setError('快捷键未能从宿主读取，当前窗口继续使用已有设置。请重新连接后重试。');
          }
        });
      void bridge
        .call('desktop.behavior.read')
        .then((value) => {
          if (active && (value as { startup?: { page?: string } })?.startup?.page === 'new-task') {
            latest.current.onNew();
          }
        })
        .catch(() => undefined);
    }
    return () => {
      active = false;
      unsubscribe();
    };
  }, [bridge]);
  useLayoutEffect(() => {
    if (!privacy.covered || !layer.current) {
      return undefined;
    }
    const previousFocus = document.activeElement;
    const blocked = new Map<HTMLElement, boolean>();
    const block = () => {
      for (const child of document.body.children) {
        if (child instanceof HTMLElement && child !== layer.current && !blocked.has(child)) {
          blocked.set(child, child.inert);
          child.inert = true;
        }
      }
    };
    block();
    layer.current.focus();
    const observer = new MutationObserver(block);
    observer.observe(document.body, { childList: true });
    return () => {
      observer.disconnect();
      for (const [child, inert] of blocked) {
        child.inert = inert;
      }
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
  }, [privacy.covered]);
  return (
    <>
      <BackgroundMedia
        resource={background}
        appearance={props.appearance}
        onError={setPlaybackError}
      />
      {error || playbackError
        ? createPortal(
            <div className={styles.runtimeNotice} role="status">
              {error || playbackError}
              <ActionButton
                emphasis="tool"
                onClick={() => {
                  setError('');
                  setPlaybackError('');
                }}
              >
                关闭
              </ActionButton>
            </div>,
            document.body,
          )
        : null}
      {privacy.covered
        ? createPortal(
            <div
              ref={layer}
              className={styles.privacy}
              role="dialog"
              aria-modal="true"
              aria-label="隐私屏"
              tabIndex={-1}
            >
              <h1>{privacy.loading ? '正在确认内容可见状态' : '工作内容已隐藏'}</h1>
              <p>
                {privacy.error
                  ? '当前无法确认窗口状态，内容保持隐藏。请检查连接后重试。'
                  : '按任意非修饰键或点击以恢复工作。恢复操作不会传给底层内容。'}
              </p>
              {privacy.error ? (
                <ActionButton data-privacy-retry="" onClick={privacy.retry}>
                  重新确认
                </ActionButton>
              ) : (
                <ActionButton onClick={(event) => privacy.resume(event.isTrusted)}>
                  恢复工作
                </ActionButton>
              )}
              <small>仅遮挡本应用内容，不改变系统锁定。</small>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
