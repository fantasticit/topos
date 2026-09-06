/**
 * **把用户给的一份文件变成消息里的一枚 `file` 芯片。两条来路，落点是同一个。**
 *
 * 两条不是并列的，**有路径就走路径**：
 *
 *  - `uploadPathAsMention`——桌面端。原生对话框挑完给一条盘上的路径，宿主自己去读，
 *    内容一个字节都不进渲染层的内存，与文件多大无关。
 *  - `uploadAsMention`——**没有原生对话框时的回退**（网页、开发服），以及粘贴和拖放
 *    （那两条拿到的本来就是 `File`，说不出自己在盘上的位置）。整份内容读成 base64
 *    塞进单帧 JSON-RPC，因此**有天花板**。
 *
 * ## 那个天花板是拿命换来的
 *
 * 回退这条上，一份 200 MiB 的文件会走成：读进内存 → base64（+33%，约 2.8 亿个字符）
 * → `JSON.stringify` 再复制一份。
 *
 * **那句 `stringify` 的代价是量过的**，量法可复现：对 4 / 8 / 16 / 24 MiB 各造一帧
 * `{jsonrpc, id, method, params:{name, base64Bytes}}`，`JSON.stringify` 取中位。
 * 四档随大小线性，**线性外推到 200 MiB 落在 0.7–1.3 秒**。
 *
 * **这个区间就是全部精度，别把它写成某个具体毫秒数**：同一台机器上换个时段重跑，四档
 * 整体差到 1.5 倍（负载不同），此前注释里那组精确到小数点的数字复现不出来。要判的是
 * 量级——一次同步调用占住主线程接近一秒或更久，而这还是在 Node 主线程上量的；真实
 * 场景里它跑在 **webview 的主线程**上，只会更慢。
 * 那一秒多里界面彻底不动。内存则是同一份数据在三处同时存在（原始字节 210 MB + base64
 * 字符串约 280 MB + `stringify` 的输出再一份），GB 级，随后进程被系统按内存杀掉、整个
 * 壳重启。（内存这一档没有逐字节量过，是按上面三份相加的推算。）
 *
 * 而收的那一侧本来就有 32 MB 的单帧上限（`ws.ts`），超了直接关掉整条控制面连接。
 * 也就是说这条路在把自己撑死之前，本来也走不通。
 *
 * 所以判据必须是「**在读内容之前**按 `size` 拦」，而不是"发出去被拒了"——
 * `readAsDataURL` 一旦调用，那几百 MB 就已经进过一次内存了。
 */
import { maxInlineUploadBytes } from '@topos/core/protocol';

import { humanBytes } from '@/shared/lib/human-bytes.js';
import type { Mention } from '@/shared/lib/mention.js';

/** 宿主落盘之后回的东西：一条**工作区内的相对路径**。 */
export interface UploadedFile {
  readonly path: string;
}

/** 把一份文件的**内容**交给宿主。给不出即没有这条能力——界面据此决定摆不摆按钮。 */
export type UploadFile = (name: string, base64Bytes: string) => Promise<UploadedFile | undefined>;

/** 把一条**本机路径**交给宿主，由它自己去读。桌面端那条。 */
export type UploadFilePath = (source: string) => Promise<UploadedFile | undefined>;

/**
 * 一次附件上传的结局。**「有话可说」与「没话可说」必须分得开**：
 *
 * - `refused` 是**有一句该摆给用户看的话**：界面自己当场拦下的（超限），或者宿主
 *   拒绝时给的那句（挑中的不是普通文件、文件被挪走、落点撞车）。两种来源归同一档
 *   ——对用户而言都是「这次没传上、原因是这个、接下来这么做」。
 * - `failed` 是**连一句话都说不出**：文件读不出来、异常里没有消息。静默不插芯片。
 */
export type AttachOutcome =
  | { readonly kind: 'attached'; readonly mention: Mention }
  | { readonly kind: 'refused'; readonly message: string }
  | { readonly kind: 'failed' };

/**
 * 这份文件塞得进控制面吗；塞不进就给出那句话，塞得进给 `undefined`。
 *
 * **两种情形下"下一步"不是同一件事**，所以话不能是同一句：桌面端还有回形针那个
 * 按钮（走原生对话框拿路径，与文件多大无关），网页端只能换一份小一点的。给同一句
 * 话必然有一头指向一个用户此刻执行不了的动作。
 */
export function oversizeUploadMessage(
  name: string,
  size: number,
  nativePicker: boolean,
): string | undefined {
  const limit = maxInlineUploadBytes();
  if (size <= limit) {
    return undefined;
  }
  const head = `${name} 有 ${humanBytes(size)}，超过单次上传的大小上限 ${humanBytes(limit)}，该文件未上传。`;
  return nativePicker
    ? `${head}请改用输入框左侧的「上传附件」按钮选择该文件，通过该方式上传不受此上限。`
    : `${head}网页版仅支持此上限内的附件。请改用桌面版上传该文件，或改为上传较小的文件。`;
}

/**
 * 一次上传的结局落到界面上。**三条入口共用这一份**（回形针按钮的两条路、粘贴 / 拖放）。
 *
 * `failed` 那一支**故意什么都不做**：走到那里说明连一句能摆给用户看的话都没有
 * （文件读不出来、异常里没有消息）。宿主**说得出话**的那些失败不走这一支——
 * 它们在 `handedTo` 里变成 `refused`，原样摆到屏幕上。
 */
export function settleAttach(
  outcome: AttachOutcome,
  place: (mention: Mention) => void,
  refuse: (message: string) => void,
): void {
  if (outcome.kind === 'attached') {
    place(outcome.mention);
  } else if (outcome.kind === 'refused') {
    refuse(outcome.message);
  }
}
