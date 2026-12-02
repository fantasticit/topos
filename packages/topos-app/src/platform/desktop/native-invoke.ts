/** 原生取消与能力缺席必须区分；取消后不触发第二个选择器或修改草稿。 */
export interface FileDialogGlobals {
  readonly __TAURI__?: { readonly core?: { readonly invoke?: DialogInvoke } } | undefined;
  readonly __TAURI_INTERNALS__?: { readonly invoke?: DialogInvoke } | undefined;
}
type DialogInvoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;
export function fileDialogInvoke(globals: FileDialogGlobals): DialogInvoke | undefined {
  return globals.__TAURI__?.core?.invoke ?? globals.__TAURI_INTERNALS__?.invoke;
}
