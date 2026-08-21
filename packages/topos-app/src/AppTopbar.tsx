import { Wifi, WifiOff } from 'lucide-react';

import { MentionText } from './MentionText.js';
import type { MainRoute } from './nav.js';
import styles from './app-topbar.module.css';

/**
 * 顶栏：**当前在哪、连没连上、这是哪段对话**。
 *
 * 模型已经在输入卡里能选。再在顶栏占一格，等于同一条事实写两遍，而对话标题
 * 反而没地方放——侧栏一折，用户不知道自己在跟哪一段说话。
 *
 * **只放有真实数据的东西。** 参考实现顶栏右侧那排图标在这里没有对应能力。
 *
 * 它同时是**窗口的拖拽带**。macOS 上标题栏已经铺进内容（`titleBarStyle: "Overlay"`），
 * 系统那条能拖的带子随之消失——不自己标出来，窗口就一处都拖不动。
 * `data-tauri-drag-region` 只对**命中的那个元素本身**生效，所以标在容器上：
 * 空白处能拖，里面的文字与状态灯照旧可点、tooltip 照旧弹得出来。
 */
const ROUTE_TITLES: Partial<Record<MainRoute, string>> = {
  launchpad: '新建任务',
  library: '资料库',
  connectors: '插件',
  workflows: '工作流',
};

export function AppTopbar(props: {
  readonly route: MainRoute;
  readonly connected: boolean;
  readonly threadId?: string;
  readonly threadTitle?: string;
}) {
  const StatusIcon = props.connected ? Wifi : WifiOff;
  const title = ROUTE_TITLES[props.route];
  return (
    <header
      data-testid="topbar"
      data-topbar="true"
      data-connected={String(props.connected)}
      data-tauri-drag-region
      className={styles.bar}
    >
      <div className={styles.lead} data-tauri-drag-region>
        {title === undefined ? null : (
          <span data-testid="topbar-title" data-topbar-route={props.route} className={styles.title}>
            {title}
          </span>
        )}
        <span
          data-testid="topbar-status"
          data-connected={String(props.connected)}
          className={styles.status}
          title={props.connected ? '已连接宿主' : '未连接宿主'}
        >
          <StatusIcon size={13} />
          {props.connected ? '已连接' : '未连接'}
        </span>
      </div>
      {props.threadId === undefined ? null : (
        <span
          data-topbar-thread="true"
          data-session-id={props.threadId}
          data-thread-title={props.threadTitle ?? ''}
          className={styles.thread}
        >
          {/*
           * 会话名里可能带 `@skill{...}` / `@expert{...}`——画成芯片，与输入框、
           * 任务清单、侧栏那一行同一个长相。直出原文的话，同一句话在四个地方有两种样子，
           * 而带花括号的那种看起来像是没渲染完。
           *
           * 原始串仍留在 `data-thread-title` 上：那是搜索与用例的判据。
           */}
          <MentionText text={props.threadTitle ?? ''} />
        </span>
      )}
    </header>
  );
}
