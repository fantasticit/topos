export interface ListedModel {
  readonly interactiveOnly?: boolean;
  readonly thinking?: import('@topos/core/thinking').ThinkingConfig | undefined;
  readonly thinkingInvalid?: boolean | undefined;
  readonly id: string;
  readonly channelId: string;
  readonly displayName: string;
  readonly channelDisplayName: string;
  readonly remoteModelId: string;
  readonly purpose: string;
  readonly inputModalities: readonly ModelModality[];
  readonly outputModalities: readonly ModelModality[];
  readonly defaults: Readonly<Record<string, unknown>> & { readonly purpose: string };
  readonly references: readonly string[];
  /** 缺失渠道或 Bearer 凭据时为 false；不可用配置只保留在管理页，不进入选择器。 */
  readonly available?: boolean | undefined;
  /**
   * `fillUsage` 与 `usageScope` 界面**不编辑，只负责原样带回去**。
   *
   * `upsertModelProfile` 是整条替换：界面不带它们，一次"改个密钥"就把用户手配的
   * 补零字段、用量口径**全部清空**，而屏幕上没有任何区别。
   *
   * `contextWindow` 与 `rpmLimit` 是表单里真正的两格（见 `ModelCenter.tsx`）：
   * 前者喂上下文预算，后者喂 RPM 闸。它们要读得回来，否则编辑时那两格永远是空白，
   * 而一次保存就把配好的数清掉。
   */
  readonly fillUsage?: readonly string[] | undefined;
  readonly contextWindow?: number | undefined;
  readonly rpmLimit?: number | undefined;
  readonly usageScope?: string | undefined;
  /** 展示用的模型资料；界面不解释运行语义，只负责显示并原样带回。 */
  readonly knowledge?: ModelKnowledge | undefined;
  /** 资料库与当前配置不一致的字段。宿主读时计算，确认后才写入。 */
  readonly suggestion?: ModelSuggestion | undefined;
}

export type ModelModality = 'text' | 'image' | 'audio' | 'video';

export type ModelFactSource = 'manual' | 'endpoint' | 'catalog' | 'canonical' | 'name';

export interface ModelThinkingFacts {
  readonly levels?: readonly string[] | undefined;
  readonly toggle?: boolean | undefined;
  readonly budget?: boolean | undefined;
}

export interface ModelKnowledge {
  readonly maxOutputTokens?: number | undefined;
  readonly dimensions?: number | undefined;
  readonly toolCalls?: boolean | undefined;
  readonly thinking?: ModelThinkingFacts | undefined;
  readonly displayName?: string | undefined;
  readonly releaseDate?: string | undefined;
  readonly sources: Readonly<Record<string, ModelFactSource>>;
  readonly catalogVersion?: string | undefined;
  readonly dismissed?: readonly string[] | undefined;
}

export interface ModelSuggestion {
  readonly purpose?: string | undefined;
  readonly inputModalities?: readonly ModelModality[] | undefined;
  readonly outputModalities?: readonly ModelModality[] | undefined;
  readonly contextWindow?: number | undefined;
  readonly thinking?: import('@topos/core/thinking').ThinkingConfig | undefined;
  readonly knowledge?: ModelKnowledge | undefined;
  readonly sources: Readonly<Record<string, ModelFactSource>>;
}

export type ModelKind =
  | 'chat'
  | 'embedding'
  | 'rerank'
  | 'image'
  | 'video'
  | 'speech'
  | 'transcription'
  | 'realtime'
  | 'unknown';

/** `model.catalog.list` / `model.catalog.probe` 的候选。 */
export interface CatalogCandidate {
  readonly id: string;
  readonly displayName?: string | undefined;
  readonly kind: ModelKind;
  readonly inputModalities?: readonly ModelModality[] | undefined;
  readonly outputModalities?: readonly ModelModality[] | undefined;
  readonly contextWindow?: number | undefined;
  readonly maxOutputTokens?: number | undefined;
  readonly dimensions?: number | undefined;
  readonly toolCalls?: boolean | undefined;
  readonly thinking?: ModelThinkingFacts | undefined;
  readonly releaseDate?: string | undefined;
  readonly sources: Readonly<Record<string, ModelFactSource>>;
  /** 缺席表示用途未识别，界面必须要求用户选择。 */
  readonly purpose?: string | undefined;
  readonly hasConsumer: boolean;
  readonly suggestedThinking?: import('@topos/core/thinking').ThinkingConfig | undefined;
  readonly configuredCount: number;
}

export interface ModelCatalogListing {
  readonly entries: readonly CatalogCandidate[];
  readonly degraded?: string | undefined;
  readonly catalogVersion?: string | undefined;
}

/** 资料库状态：`model.knowledge.status` / `model.knowledge.refresh` 的返回。 */
export interface ModelKnowledgeStatus {
  readonly version: string;
  readonly updatedAt?: string | undefined;
  readonly autoUpdate: boolean;
}

export interface ListedModelChannel {
  readonly provider?: import('@topos/core').ModelChannel['provider'];
  readonly providerAvailable?: boolean;
  readonly id: string;
  readonly displayName: string;
  readonly providerId?: string | undefined;
  readonly protocol: 'openai-compatible' | 'anthropic-messages' | 'local-client';
  readonly baseUrl: string;
  readonly auth: 'bearer' | 'none';
  readonly apiKeySet: boolean;
  /** 宿主最近一次对该来源做最小生成探测的结论；来源改过或从未探测时缺席。 */
  readonly connection?:
    { readonly status: 'connected' | 'failed'; readonly category?: string | undefined } | undefined;
}

export interface ModelRequirement {
  readonly purpose: string;
  readonly inputModalities?: readonly ModelModality[] | undefined;
  readonly outputModalities?: readonly ModelModality[] | undefined;
}

export interface ModelBindingRequirements {
  readonly anyOf: readonly ModelRequirement[];
}
