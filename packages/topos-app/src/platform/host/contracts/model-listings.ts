export interface ListedModel {
  readonly thinking?: import('@topos/core/thinking').ThinkingConfig | undefined;
  readonly thinkingInvalid?: boolean | undefined;
  readonly id: string;
  readonly channelId: string;
  readonly displayName: string;
  readonly channelDisplayName: string;
  readonly remoteModelId: string;
  readonly purpose: 'chat' | 'embedding' | 'rerank' | 'image-generation' | 'unclassified';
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
}

export type ModelModality = 'text' | 'image' | 'audio' | 'video';

export interface ListedModelChannel {
  readonly id: string;
  readonly displayName: string;
  readonly providerId?: string | undefined;
  readonly protocol: 'openai-compatible';
  readonly baseUrl: string;
  readonly auth: 'bearer' | 'none';
  readonly apiKeySet: boolean;
}

export interface ModelRequirement {
  readonly purpose: 'chat' | 'embedding' | 'rerank' | 'image-generation';
  readonly inputModalities?: readonly ModelModality[] | undefined;
  readonly outputModalities?: readonly ModelModality[] | undefined;
}

export interface ModelBindingRequirements {
  readonly anyOf: readonly ModelRequirement[];
}
