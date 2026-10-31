/** 资料库的公共词汇。与 `@topos/core` 同名的模态字面量只在结构上相等，本包不依赖 core。 */
export type CatalogModality = 'text' | 'image' | 'audio' | 'video';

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

/** `manual` 只由写入方记录；解析器产出其余四种。 */
export type FactSource = 'manual' | 'endpoint' | 'catalog' | 'canonical' | 'name';

export interface ModelThinkingFacts {
  readonly levels?: readonly string[];
  readonly toggle?: boolean;
  readonly budget?: boolean;
}

export interface ModelFacts {
  readonly displayName?: string;
  readonly kind: ModelKind;
  readonly inputModalities?: readonly CatalogModality[];
  readonly outputModalities?: readonly CatalogModality[];
  readonly contextWindow?: number;
  readonly maxOutputTokens?: number;
  readonly dimensions?: number;
  readonly toolCalls?: boolean;
  /**
   * 缺席分两种：`sources.thinking` 也缺席是「未知」，在场是「资料明确不支持」。
   * 空对象表示支持但资料没给档位。
   */
  readonly thinking?: ModelThinkingFacts;
  readonly releaseDate?: string;
  /** 键为上面的字段名。 */
  readonly sources: Readonly<Record<string, FactSource>>;
}

/** 端点 `/models` 能告诉我们的那部分。 */
export interface EndpointFacts {
  readonly displayName?: string | undefined;
  readonly contextWindow?: number | undefined;
  readonly maxOutputTokens?: number | undefined;
  readonly inputModalities?: readonly CatalogModality[] | undefined;
}

/** 快照里的一条记录。键名压缩过：约九千条记录里，每多一个字母就多九 KB。 */
export interface CatalogRecord {
  /** 显示名 */
  readonly n?: string;
  /** 类型 */
  readonly k: ModelKind;
  /** 输入模态 */
  readonly i?: readonly CatalogModality[];
  /** 输出模态 */
  readonly o?: readonly CatalogModality[];
  /** 上下文窗口 */
  readonly c?: number;
  /** 最大输出 */
  readonly m?: number;
  /** 向量维度 */
  readonly e?: number;
  /** 工具调用 */
  readonly t?: boolean;
  /** 思考：`false` 是明确不支持 */
  readonly r?: false | { readonly l?: readonly string[]; readonly g?: true; readonly b?: true };
  /** 发布日期 */
  readonly d?: string;
}

export interface CatalogProvider {
  readonly hosts?: readonly string[];
  readonly models: Readonly<Record<string, CatalogRecord>>;
}

export interface CatalogSnapshot {
  readonly schema: 1;
  readonly version: string;
  readonly providers: Readonly<Record<string, CatalogProvider>>;
  /**
   * 去掉组织前缀后的短 ID → 跨提供商时该用的记录。字符串是指向原厂记录的引用
   * （`提供商/模型键`），对象是没有原厂记录时合并出的保守值。
   */
  readonly shared: Readonly<Record<string, CatalogRecord | string>>;
}

export interface ProviderLocator {
  readonly providerId?: string | undefined;
  readonly baseUrl?: string | undefined;
}

export type SuggestedThinking =
  | {
      readonly kind: 'toggle';
      readonly mapping: 'thinking.type' | 'enable_thinking';
      readonly defaultValue: string;
    }
  | {
      readonly kind: 'levels';
      readonly mapping:
        'reasoning_effort' | 'thinking.type+reasoning_effort' | 'enable_thinking+reasoning_effort';
      readonly defaultValue: string;
      readonly options: readonly {
        readonly value: string;
        readonly label?: string;
        readonly enabled: boolean;
        readonly off?: boolean;
      }[];
    };
