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
 *
 * **阶梯本身不在这个文件里**（见 `pick-native.ts`）：附件那条按钮走的是同一条阶梯，
 * 抄第二份的代价是两份三态语义分头漂移，而漂移的形态是"点了没反应"或"弹两个框"。
 */
import { pickNativePaths, type NativeInvokeGlobals } from './pick-native.js';

export type ArchivePick =
  | { readonly kind: 'picked'; readonly path: string }
  /** 用户按了取消。**什么都不做**——退回网页版文件框会让人莫名其妙。 */
  | { readonly kind: 'cancelled' }
  /** 这个环境没有原生对话框（浏览器里跑的开发服，或旧外壳配新页面）。 */
  | { readonly kind: 'unsupported' };

export interface ArchivePickerGlobals extends NativeInvokeGlobals {
  readonly __TOPOS_PICK_ARCHIVE?: (() => Promise<string | undefined>) | undefined;
}

/**
 * 那条三级阶梯本身在 `pick-native.ts`，与附件那条共用一份。
 *
 * 这一层只做**一件事**：把复数收窄成单数。装技能一次只装一个包——`installSkills`
 * 收的是一条 `source`，而"一次挑了几份"在那一侧没有任何意义。
 */
export async function pickArchivePath(globals: ArchivePickerGlobals): Promise<ArchivePick> {
  const picked = await pickNativePaths(globals, 'pick_file', globals.__TOPOS_PICK_ARCHIVE);
  if (picked.kind !== 'picked') {
    return picked;
  }
  const [first] = picked.paths;
  return first === undefined ? { kind: 'cancelled' } : { kind: 'picked', path: first };
}

declare global {
  interface Window {
    __TOPOS_PICK_ARCHIVE?: () => Promise<string | undefined>;
  }
}
