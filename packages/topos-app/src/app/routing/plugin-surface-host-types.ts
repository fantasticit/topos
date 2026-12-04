import type { SurfacePlatformRequest, SurfaceReport } from '@topos/plugin-contract';
import type { SummonRef } from '@topos/core/protocol';

import type { PluginCatalogSurface } from '@/features/capabilities/data/index.js';
import type { AppearancePlatformPort } from './plugin-surface-appearance.js';
import type { InputRequestPlatformPort } from './plugin-surface-input-request.js';
import type { SurfaceComposerPort, SurfacePanelOpener } from './plugin-surface-hosting.js';
import type { SurfaceTopicSource } from './plugin-surface-topics.js';
import type { SurfaceFailureReason } from './plugin-surface-load.js';
import type { EmbeddedSurfaceModule } from './embedded-surface-module.js';

export interface PluginSurfaceHostProps {
  readonly active: boolean;
  /** 缓存的路由页可保留会话，但隐藏时必须结束仍在等待确认的授权。 */
  readonly visible?: boolean | undefined;
  /** 浮层等驻留界面此刻是否真正展示，不改变后台装载与订阅。 */
  readonly presented?: boolean | undefined;
  readonly appearance?: AppearancePlatformPort | undefined;
  readonly assets?: readonly unknown[] | undefined;
  readonly bridge?: PluginSurfaceBridge | undefined;
  /**
   * 挂载点陈述的容器事实：这块界面处在遮挡工作栏的弹窗里（UX 断连保留 补充规则）。工作栏「未连接」
   * 此时看不见，所以非页面型布局断连时同样出说明条。只表达容器，不表达槽位或插件。
   */
  readonly coversWorkbar?: boolean | undefined;
  /** 输入框扩展：读草稿开头收件人、写本插件的提交附注（已按本插件绑好）。 */
  readonly composer?: SurfaceComposerPort | undefined;
  /** 面板：打开它时交的那份参数（`surface.panel` 读回）。 */
  readonly panelInput?: Readonly<Record<string, unknown>> | undefined;
  readonly conversation?: Readonly<{
    sessionId: string;
    title: string;
    pulse: number;
    phase?: string | undefined;
    /** 这段对话带着谁（召唤引用；平台概念，插件据它找召唤目录里那张卡）。 */
    summon?: Readonly<{ provider: string; id: string }> | undefined;
  }>;
  readonly conversations?:
    | readonly {
        readonly workspaceId: string;
        readonly sessionId: string;
        /** 会话的显示名（侧栏那一行）；界面经 `conversation.list` 只读到这三格。 */
        readonly title?: string | undefined;
      }[]
    | undefined;
  readonly keepAwake?: boolean | undefined;
  /** 测试注入口；生产使用原生动态 import，URL 由 Host 短期会话签发。 */
  readonly loadModule?: ((url: string) => Promise<EmbeddedSurfaceModule>) | undefined;
  readonly inputRequest?: InputRequestPlatformPort | undefined;
  /**
   * `transcript-card` 槽：交给界面的这一组实时卡实例（design §23.22）。连上时推一次，之后每次变化
   * 整组再推；只经这次会话的独占端口到达。
   */
  readonly instances?: readonly { readonly key: string; readonly payload: unknown }[] | undefined;
  readonly models?: readonly unknown[] | undefined;
  readonly location?: ReturnType<typeof import('./surface-location-store.js').surfaceLocationPort>;
  readonly navigation?:
    | {
        readonly targets: Readonly<Record<string, string>>;
        open(handle: string): void;
      }
    | undefined;
  readonly onCompose?: ((text: string) => void) | undefined;
  /**
   * 会话、地址、资源加载与启动失败，或在统一加载时限内没有就绪时通知外层；
   * 外层可换成自己的失败态（检视分区即如此）。
   */
  readonly onFailure?: ((reason: SurfaceFailureReason) => void) | undefined;
  /**
   * 界面经 `surface.dismiss` 请求收起承载它的浮层（焦点在 iframe 内按 Esc）。不给即拒收；
   * 返回 `false` 表示此刻没有打开的浮层可收。只经这次会话的独占端口到达，会话一换旧端口即作废。
   */
  readonly onDismiss?: (() => boolean) | undefined;
  /** 请求宿主选择一个本地文件夹；取消返回 undefined。 */
  readonly onPickFolder?: (() => Promise<string | undefined>) | undefined;
  /** 接收界面经 `surface.report` 上报的摘要；不给即拒收。 */
  readonly onReport?: ((report: SurfaceReport) => void) | undefined;
  readonly onOpenConversationById?: ((workspaceId: string, sessionId: string) => void) | undefined;
  readonly onConversation?: ((workspaceId: string, sessionId: string) => void) | undefined;
  /** 插件界面请求创建一件新任务，可选带上召唤对象；平台决定真正的路由与会话落盘。 */
  readonly onCreateConversation?:
    ((summon: SummonRef | undefined, prompt: string) => void) | undefined;
  /**
   * `conversation.reveal`：把转录滚到**本界面所属插件**自己的那张键控卡；回 `false` 即转录里此刻
   * 没有那张卡。不给即拒收（design §23.22）。
   */
  readonly onReveal?: ((key: string) => boolean) | undefined;
  readonly onSaveKeepAwake?: ((enabled: boolean) => Promise<void>) | undefined;
  readonly onWorkspace?: ((workspaceId: string) => void) | undefined;
  readonly surface: PluginCatalogSurface;
  readonly summons?: readonly unknown[] | undefined;
  readonly workspace?: Readonly<{ id: string; name: string }> | undefined;
  readonly workspaces?: readonly Readonly<{ id: string; name: string }>[] | undefined;
}

export type SurfacePlatform = Pick<
  PluginSurfaceHostProps,
  | 'composer'
  | 'panelInput'
  | 'assets'
  | 'appearance'
  | 'conversation'
  | 'conversations'
  | 'keepAwake'
  | 'inputRequest'
  | 'models'
  | 'navigation'
  | 'location'
  | 'onCompose'
  | 'onPickFolder'
  | 'onConversation'
  | 'onOpenConversationById'
  | 'onCreateConversation'
  | 'onReveal'
  | 'onSaveKeepAwake'
  | 'onWorkspace'
  | 'summons'
  | 'workspace'
  | 'workspaces'
> & {
  readonly clientNotifications?: boolean | undefined;
  readonly openPanel?: SurfacePanelOpener | undefined;
  readonly onAuthorizeProcesses?:
    | ((
        requests: Extract<
          SurfacePlatformRequest,
          { readonly capability: 'process-grants.authorize' }
        >['input']['requests'],
      ) => Promise<boolean>)
    | undefined;
};

export interface PluginSurfaceBridge extends SurfaceTopicSource {
  readonly previewOrigin?: string | undefined;
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
}
