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
  /**
   * **漏掉这一格的现象是整页没有抬头**：页面本身好好的，没有任何一处报错。
   * 它与 `launchpad` 的「新建任务」是两个去处，因此名字必须分得开。
   */
  automation: '定时任务',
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
        {/*
         * **连上了就不吭声，断了才说话。**
         *
         * 「已连接」是常态——把常态摆在标题旁边，等于每一页的抬头都多一句永远不变的
         * 废话，而真正要紧的那一档（断开）反倒淹在里面。异常态仍然显式说出来：
         * `app-flows.ts` 那句引导指的就是**这一格**（「请留意顶栏的『未连接』提示，
         * 该提示消失后重试」），断开时它必须在，而且那三个字必须与这里一字不差。
         *
         * 外层 `data-connected` 照旧写着，样式与用例读的是它，不受这条影响。
         */}
        {props.connected ? null : (
          <span
            data-testid="topbar-status"
            data-connected="false"
            className={styles.status}
            title="未连接到后台服务"
          >
            <StatusIcon size={13} />
            未连接
          </span>
        )}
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
