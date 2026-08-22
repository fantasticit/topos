/**
 * 选一个本地压缩包。顺序与 `pick-folder.ts` 同构：
 * 1. 测试/壳注入的 `__TOPOS_PICK_ARCHIVE`
 * 2. Tauri `pick_file`（`__TAURI__.core` 或 `__TAURI_INTERNALS__`）
 * 3. 都没有 → `unsupported`，由调用方退回 `<input type="file">`
 *
 * **拿得到路径就别读内容**：webview 里的 `File` 说不出自己在盘上的位置，于是
 * 压缩包只能走「读进内存 → base64（+37%）→ JSON 串 → WebSocket → 解码 → 写回盘」，
 * 而 `installSkills` 要的本来就是一条路径。那一整圈上实测出过两处毛病（控制面的
 * 消息上限对单帧形同虚设、接收是 O(n²)），走路径之后它们与这条路彻底无关。
 */
export type ArchivePick =
  | { readonly kind: 'picked'; readonly path: string }
  /** 用户按了取消。**什么都不做**——退回网页版文件框会让人莫名其妙。 */
  | { readonly kind: 'cancelled' }
  /** 这个环境没有原生对话框（浏览器里跑的开发服，或旧外壳配新页面）。 */
  | { readonly kind: 'unsupported' };

type InvokeFn = (command: string) => Promise<unknown>;

export interface ArchivePickerGlobals {
  readonly __TOPOS_PICK_ARCHIVE?: (() => Promise<string | undefined>) | undefined;
  readonly __TAURI__?: { readonly core?: { readonly invoke?: InvokeFn } | undefined } | undefined;
  readonly __TAURI_INTERNALS__?: { readonly invoke?: InvokeFn } | undefined;
}

export async function pickArchivePath(globals: ArchivePickerGlobals): Promise<ArchivePick> {
  if (globals.__TOPOS_PICK_ARCHIVE !== undefined) {
    return pickOf(await globals.__TOPOS_PICK_ARCHIVE());
  }
  const invoke = globals.__TAURI__?.core?.invoke ?? globals.__TAURI_INTERNALS__?.invoke;
  if (invoke === undefined) {
    return { kind: 'unsupported' };
  }
  try {
    const picked = await invoke('pick_file');
    return pickOf(typeof picked === 'string' ? picked : undefined);
  } catch {
    /*
     * 命令没注册（旧外壳配新页面）与对话框自己出错，在这里分不开，也不必分：
     * 两种情形下退回 `<input type="file">` 都仍然装得上，而当成"取消"会让
     * 那个按钮点下去毫无反应。
     */
    return { kind: 'unsupported' };
  }
}

function pickOf(path: string | undefined): ArchivePick {
  return path === undefined || path === '' ? { kind: 'cancelled' } : { kind: 'picked', path };
}

declare global {
  interface Window {
    __TOPOS_PICK_ARCHIVE?: () => Promise<string | undefined>;
  }
}
