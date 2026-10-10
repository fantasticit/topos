import type { AgentEvent } from '@topos/core/protocol';

/** 呈现落到哪一条会话；工作区显式给出，平台不从「当前选中」去猜。 */
export interface PluginPresentTarget {
  readonly sessionId: string;
  readonly workspaceId: string;
}

export interface PluginPresentOptions {
  /** 这些帧属于哪一轮：实时帧按它分账去重，重放时按它归入那一轮。 */
  readonly runId?: string | undefined;
  /** 归并键：平台不解释，原样交给消费方把同键的帧并在一起。 */
  readonly correlation?: { readonly key: string } | undefined;
  /** 只含协议已知事件的等价呈现，给不认识私有帧的宿主（终端）重放用。 */
  readonly portable?: readonly AgentEvent[] | undefined;
  /** 只给插件自己回读的记录载荷（平台不解释、不展示），必须是 JSON 对象。 */
  readonly payload?: Readonly<Record<string, unknown>> | undefined;
  /**
   * `both`（缺省）先落盘、再推给在线客户端；`record` 只落盘；`live` 只推送，跑完就散、
   * 不进日志也永不进模型请求。
   */
  readonly delivery?: 'both' | 'record' | 'live' | undefined;
  /**
   * `false`：这些帧由别处承载（例如交给了派活方，由它画在自己的卡片里），平台只落盘供本插件
   * 回读——**不推给在线客户端，重放也不展开进转录**。判据封存在事件上，刷新重连与重开会话
   * 同一个答案。不能与 `delivery: 'live'` 同用（既不落盘又不上屏等于没说）。
   */
  readonly transcript?: false | undefined;
}

/**
 * **会话呈现端口（U18）：插件把一段 agent 帧放进会话，平台只记录与转发。**
 *
 * 落盘时平台以调用方命名空间 `pluginEventType(<插件>, 'presentation')` 追加一条扩展事件，
 * 封存 `uiPresentation: { kind: 'agent-events', … }` 与 `modelProjection: none`——这些帧
 * **永不进模型请求**；需要模型读到的结论，插件必须在自己的事件上封存模型判定。
 * 先写日志再推送（「模型可见即已记录」的同一条纪律落在展示上），重放由 core 原样展开，
 * 不回调任何在线投影器。
 *
 * 端口由平台按调用方确切 generation 签发，身份不由插件自报；该代排空后调用一律拒绝。
 */
export interface PluginSessionPresenter {
  present(
    target: PluginPresentTarget,
    events: readonly AgentEvent[],
    options?: PluginPresentOptions,
  ): Promise<void>;
}

/** 落盘用的本地事件名：与调用方插件标识一起组成 `plugin.<pluginKey>.presentation`。 */
export const PLUGIN_PRESENTATION_EVENT_LOCAL = 'presentation';
