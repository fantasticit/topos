/**
 * 把一份文件交给系统默认应用：内容与名字装成一段原始字节，交给壳的
 * `open_with_default_app`（`topos-desktop` 的 `INVOKE_ALLOWLIST` 与 `default-app.rs`）。
 *
 * **放不放行由壳说了算**：名字只取最后一段、扩展名过白名单、副本写在缓存目录里，
 * 三道都在 Rust 侧——页面上跑着与本应用同权限的插件 UI，校验不能放在它够得着的地方。
 *
 * 不在桌面壳里（浏览器开发服）时返回 `undefined`，预览栏据此不摆这枚按钮。
 */
import type { DefaultAppOpener } from '@topos/ui/shared/ui/DefaultAppOpenerProvider.js';

/** 壳里那条命令的名字。**只此一处**。 */
export const OPEN_WITH_DEFAULT_APP_COMMAND = 'open_with_default_app';

type RawInvoke = (command: string, args?: unknown) => Promise<unknown>;

export interface DefaultAppGlobals {
  readonly __TAURI__?: { readonly core?: { readonly invoke?: RawInvoke } | undefined } | undefined;
  readonly __TAURI_INTERNALS__?: { readonly invoke?: RawInvoke } | undefined;
}

/** 前 4 字节是名字的 UTF-8 长度（大端），随后是名字，余下是内容。 */
export function defaultAppPayloadOf(name: string, bytes: Uint8Array): Uint8Array {
  const encodedName = new TextEncoder().encode(name);
  const payload = new Uint8Array(4 + encodedName.length + bytes.length);
  new DataView(payload.buffer).setUint32(0, encodedName.length);
  payload.set(encodedName, 4);
  payload.set(bytes, 4 + encodedName.length);
  return payload;
}

export function defaultAppOpenerOf(globals: DefaultAppGlobals): DefaultAppOpener | undefined {
  const invoke = globals.__TAURI__?.core?.invoke ?? globals.__TAURI_INTERNALS__?.invoke;
  if (invoke === undefined) {
    return undefined;
  }
  return async (file) => {
    await invoke(OPEN_WITH_DEFAULT_APP_COMMAND, defaultAppPayloadOf(file.name, file.bytes));
  };
}
