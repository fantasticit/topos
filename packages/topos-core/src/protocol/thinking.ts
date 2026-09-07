export type ThinkingToggleParameter = 'thinking.type' | 'enable_thinking';
export type ThinkingLevelMapping =
  'reasoning_effort' | 'thinking.type+reasoning_effort' | 'enable_thinking+reasoning_effort';

export interface ThinkingOption {
  readonly value: string;
  readonly label?: string;
  readonly enabled: boolean;
  /** 只有显式声明的关闭选项才使用关闭语义。 */
  readonly off?: boolean;
}

export type ThinkingConfig =
  | { readonly kind: 'fixed' }
  | {
      readonly kind: 'toggle';
      readonly mapping: ThinkingToggleParameter;
      readonly defaultValue: string;
    }
  | {
      readonly kind: 'levels';
      readonly mapping: ThinkingLevelMapping;
      readonly defaultValue: string;
      readonly options: readonly ThinkingOption[];
    };

/** 已解析的运行参数，不再读取可变模型默认值。 */
export interface ThinkingRequest {
  readonly effort?: string;
  readonly toggle?: {
    readonly parameter: ThinkingToggleParameter;
    readonly enabled: boolean;
  };
}
