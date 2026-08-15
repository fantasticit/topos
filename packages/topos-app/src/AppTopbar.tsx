import { Wifi, WifiOff } from 'lucide-react';

import type { ListedModel } from './live-state.js';
import type { MainRoute } from './nav.js';
import styles from './app-topbar.module.css';

/**
 * 顶栏：**当前在哪、连没连上、用的哪个模型**。
 *
 * 三样都是主区从第一个像素就该答上来的问题，而此前一个都答不上：断线时唯一的
 * 迹象是一句飘在内容里的错误文本，"这次用哪个模型"要翻进设置浮层才看得到。
 *
 * **只放有真实数据的东西。** 参考实现顶栏右侧那排图标（搜索 / 分享 / 历史 / 面板）
 * 在这里没有对应能力——画上去就是一排点了没反应的按钮，那比空着更糟。
 * 有能力的那天再加，用例里钉着"顶栏里一个 button 都没有"。
 */
const ROUTE_TITLES: Record<MainRoute, string> = {
  launchpad: '新建任务',
  transcript: '助理',
  library: '资料库',
  connectors: '连接器',
  workflows: '工作流',
};

export function AppTopbar(props: {
  readonly route: MainRoute;
  readonly connected: boolean;
  readonly models: readonly ListedModel[];
  readonly currentModelId: string | null;
}) {
  const current = props.models.find((model) => model.id === props.currentModelId);
  const StatusIcon = props.connected ? Wifi : WifiOff;
  return (
    <header
      data-testid="topbar"
      data-topbar="true"
      data-connected={String(props.connected)}
      className={styles.bar}
    >
      <span data-testid="topbar-title" className={styles.title}>
        {ROUTE_TITLES[props.route]}
      </span>
      <span
        data-testid="topbar-status"
        data-connected={String(props.connected)}
        className={styles.status}
        title={props.connected ? '已连接宿主' : '未连接宿主'}
      >
        <StatusIcon size={13} />
        {props.connected ? '已连接' : '未连接'}
      </span>
      {/*
        没选模型时**不留一块空白**：空白让人以为界面没加载完，而"还没选"是一个
        需要用户动手的状态，得说出来。
      */}
      <span
        data-testid="topbar-model"
        data-model-id={current?.id ?? ''}
        className={styles.model}
        title={current === undefined ? '还没有选模型' : `${current.displayName} · ${current.model}`}
      >
        {current === undefined ? '未选模型' : current.displayName}
      </span>
    </header>
  );
}
