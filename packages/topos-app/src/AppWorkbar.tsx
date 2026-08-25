import { Button } from 'antd';
import { Minus, Square, WifiOff, X } from 'lucide-react';

import { MentionText } from './MentionText.js';
import type { MainRoute } from './nav.js';
import { runWindowControl, type WindowControlGlobals } from './window-controls.js';
import { isTauriRuntime, resolveWindowChrome, type TauriGlobals } from './window-chrome.js';
import styles from './app-workbar.module.css';

/** 工作栏只呈现对当前工作有用的上下文。 */
const ROUTE_TITLES: Partial<Record<MainRoute, string>> = {
  launchpad: '新建任务',
  library: '资料库',
  connectors: '插件',
  workflows: '工作流',
  automation: '定时任务',
};

function WindowControls() {
  const run = (action: 'minimize' | 'toggle-maximize' | 'close'): void => {
    void runWindowControl(window as unknown as WindowControlGlobals, action);
  };
  return (
    <div className={styles.controls} data-window-controls="true">
      <Button
        type="text"
        className={styles.control ?? ''}
        data-window-control="minimize"
        aria-label="最小化窗口"
        title="最小化"
        icon={<Minus size={15} aria-hidden="true" />}
        onClick={() => {
          run('minimize');
        }}
      />
      <Button
        type="text"
        className={styles.control ?? ''}
        data-window-control="toggle-maximize"
        aria-label="最大化或还原窗口"
        title="最大化或还原"
        icon={<Square size={12} aria-hidden="true" />}
        onClick={() => {
          run('toggle-maximize');
        }}
      />
      <Button
        type="text"
        className={styles.control ?? ''}
        data-window-control="close"
        aria-label="关闭窗口"
        title="关闭"
        icon={<X size={16} aria-hidden="true" />}
        onClick={() => {
          run('close');
        }}
      />
    </div>
  );
}

/**
 * 悬浮在内容之上的沉浸式工作栏，同时承担无边框窗口的拖拽区域。
 * 外层保留呼吸空间，信息集中在半透明表面中，不再形成横贯窗口的实体工具条。
 */
export function AppWorkbar(props: {
  readonly route: MainRoute;
  readonly connected: boolean;
  readonly threadId?: string;
  readonly threadTitle?: string;
}) {
  const title = ROUTE_TITLES[props.route];
  const chrome = resolveWindowChrome({
    userAgent: window.navigator.userAgent,
    inTauri: isTauriRuntime(window as unknown as TauriGlobals),
  });
  return (
    <header
      data-testid="workbar"
      data-workbar="immersive"
      data-connected={String(props.connected)}
      data-window-controls-layout={chrome.customWindowControls ? 'balanced' : 'system'}
      data-tauri-drag-region
      className={styles.bar}
    >
      {chrome.customWindowControls ? (
        <span
          aria-hidden="true"
          className={styles.windowControlsBalance}
          data-window-controls-balance="true"
          data-tauri-drag-region
        />
      ) : null}
      <div className={styles.content} data-workbar-content data-tauri-drag-region>
        <div className={styles.lead} data-tauri-drag-region>
          {title === undefined ? null : (
            <span
              data-testid="workbar-title"
              data-workbar-route={props.route}
              data-tauri-drag-region
              className={styles.title}
            >
              {title}
            </span>
          )}
          {props.connected ? null : (
            <span
              data-testid="workbar-status"
              data-connected="false"
              data-tauri-drag-region
              className={styles.status}
              title="未连接到后台服务"
            >
              <WifiOff size={13} />
              未连接
            </span>
          )}
        </div>
        {props.threadId === undefined ? null : (
          <span
            data-workbar-thread="true"
            data-session-id={props.threadId}
            data-thread-title={props.threadTitle ?? ''}
            data-tauri-drag-region
            className={styles.thread}
          >
            <MentionText text={props.threadTitle ?? ''} />
          </span>
        )}
      </div>
      {chrome.customWindowControls ? <WindowControls /> : null}
    </header>
  );
}
