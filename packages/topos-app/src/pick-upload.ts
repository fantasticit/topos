/**
 * 选要作为附件上传的本机文件。**拿得到路径就别读内容。**
 *
 * ## 为什么必须有这条
 *
 * webview 里的 `File` 说不出自己在盘上的位置，于是附件此前只有一条路：整份内容读进
 * 内存 → base64（+33%）→ 塞进**一帧** JSON-RPC → WebSocket。一份 200 MB 的文件在
 * 那条路上，`JSON.stringify` 一次就要同步阻塞主线程近一秒、常驻内存涨到 GB 级——
 * 用户看到的是界面完全没有反应，随后 webview 进程被系统按内存杀掉，整个壳重启。
 *
 * 而收的那一侧本来就有 32 MB 的单帧上限（`ws.ts`）。也就是说那条路在把自己撑死
 * 之前，本来也走不通。
 *
 * 技能安装那条路早就改成了走原生对话框（`pick-archive.ts`），**附件这条一直没跟上**
 * ——同一个坑修过一次，只修了一半。
 *
 * ## 为什么不复用 `pick_file`
 *
 * 壳里那条命令带着技能压缩包的后缀过滤器（`zip / tar / tgz / gz`）。附件可以是任何
 * 东西：拿它去挑一张 PNG，用户会打开一个什么都选不中的对话框。**过滤器属于命令
 * 自己**，不该由页面传下去——所以是另一条命令，而不是给这条加参数。
 */
import {
  pickNativePaths,
  invokeOf,
  type NativeInvokeGlobals,
  type PathPick,
} from './pick-native.js';

/** 壳那一侧的命令名。见 `topos-desktop` 的 `INVOKE_ALLOWLIST` 与 `lib.rs`。 */
const PICK_UPLOAD_COMMAND = 'pick_upload_files';

export interface UploadPickerGlobals extends NativeInvokeGlobals {
  readonly __TOPOS_PICK_UPLOAD?:
    (() => Promise<readonly string[] | string | undefined>) | undefined;
}

/** 挑几份要上传的文件，回它们在盘上的路径。三态语义见 `PathPick`。 */
export async function pickUploadPaths(globals: UploadPickerGlobals): Promise<PathPick> {
  return pickNativePaths(globals, PICK_UPLOAD_COMMAND, globals.__TOPOS_PICK_UPLOAD);
}

/**
 * 这个环境有没有原生文件对话框。**只看有没有，不弹。**
 *
 * 唯一的用处是**决定超限那句话怎么写**：桌面端还有「用回形针按钮选文件」这条出路
 * （走路径，与文件多大无关），网页端没有。给两边同一句话，必然有一头指向一个用户
 * 此刻执行不了的动作。
 */
export function nativeFilePickerAvailable(globals: UploadPickerGlobals): boolean {
  return globals.__TOPOS_PICK_UPLOAD !== undefined || invokeOf(globals) !== undefined;
}

declare global {
  interface Window {
    __TOPOS_PICK_UPLOAD?: () => Promise<readonly string[] | string | undefined>;
  }
}
