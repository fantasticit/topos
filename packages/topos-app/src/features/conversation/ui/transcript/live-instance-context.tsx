/**
 * **实时卡实例的平台端口**（design §23.22）：一组实例由谁画、画不了时说什么。
 *
 * 功能层不认识插件界面怎么开（那是 app 层 `PluginSurfaceHost` 的事），于是组合根把两件事做成一个
 * 端口递进来：这个 owner 的这个 `transcript-card` 界面此刻在不在、以及把一组实例交给它画。
 * 端口缺席（没连上后台服务）时一律按通用卡画，不摆任何说明。
 */
import { createContext, useContext, type ReactNode } from 'react';
import type { SurfaceReport } from '@topos/plugin-contract';

export type LiveInstanceSurfaceState =
  | { readonly kind: 'available'; readonly title: string }
  | { readonly kind: 'disabled'; readonly title: string }
  | { readonly kind: 'missing' }
  /**
   * owner 还在目录里，但已不再声明这个界面（插件升级时撤下了它）：日志里落过盘的旧实例平台不画——
   * 通用卡只剩一个标题，对用户没有信息量。按「界面声明不存在」判定，不认识任何插件。
   */
  | { readonly kind: 'retired' };

export interface LiveInstanceRenderInput {
  readonly owner: string;
  readonly surface: string;
  /** 每次「重新加载」加一：取新的界面会话与端口。 */
  readonly generation: number;
  readonly instances: readonly { readonly key: string; readonly payload: unknown }[];
  readonly onReport: (report: SurfaceReport) => void;
  readonly onFailure: () => void;
}

export interface LiveInstancePort {
  /** 当前会话身份；同会话的摘要脉冲不重置实例位置。 */
  readonly identity?: string;
  stateOf(owner: string, surface: string): LiveInstanceSurfaceState;
  render(input: LiveInstanceRenderInput): ReactNode;
  readonly onManagePlugins?: (() => void) | undefined;
}

const LiveInstances = createContext<LiveInstancePort | undefined>(undefined);

export function LiveInstanceProvider(props: {
  readonly port: LiveInstancePort | undefined;
  readonly children: ReactNode;
}) {
  return <LiveInstances.Provider value={props.port}>{props.children}</LiveInstances.Provider>;
}

export function useLiveInstancePort(): LiveInstancePort | undefined {
  return useContext(LiveInstances);
}
