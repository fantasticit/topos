/** 选择身份与连接、档案身份分开；组只由显式支持的调用方启用。 */
export type ModelSelection =
  | { readonly kind: 'profile'; readonly profileId: string; readonly thinkingValue?: string }
  | { readonly kind: 'group'; readonly groupId: string }
  | EngineModelSelection;

/**
 * 某插件贡献的整会话执行引擎行：交给 `owner` 这一个插件整会话处理，不走主模型。
 * `ref` 是该插件自有的不透明串，平台原样交回，不解析。
 */
export interface EngineModelSelection {
  readonly kind: 'engine';
  readonly owner: string;
  readonly engineId: string;
  readonly ref: string;
  /** 提交时这一句的思考档位（引擎自报的档名之一）；只在发送那一刻带，选择身份不含它。 */
  readonly thinking?: string;
}

/** 两个引擎选择是否指同一行（同一插件、同一引擎、同一引用）。 */
export function sameEngineChoice(
  a: Pick<EngineModelSelection, 'owner' | 'engineId' | 'ref'>,
  b: Pick<EngineModelSelection, 'owner' | 'engineId' | 'ref'>,
): boolean {
  return a.owner === b.owner && a.engineId === b.engineId && a.ref === b.ref;
}
