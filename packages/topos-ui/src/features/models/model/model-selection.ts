/** 选择身份与连接、档案身份分开；组只由显式支持的调用方启用。 */
export type ModelSelection =
  | { readonly kind: 'profile'; readonly profileId: string; readonly thinkingValue?: string }
  | { readonly kind: 'group'; readonly groupId: string };
