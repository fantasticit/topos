/**
 * **把用户给的一份文件变成消息里的一枚 `file` 芯片。两条来路，落点是同一个。**
 *
 * 两条不是并列的，**有路径就走路径**：
 *
 *  - `uploadPathAsMention`——桌面端。原生对话框挑完给一条盘上的路径，宿主自己去读，
 *    内容一个字节都不进渲染层的内存，与文件多大无关。
 *  - `uploadAsMention`——**没有原生对话框时的回退**（网页、开发服），以及粘贴和拖放
 *    （那两条拿到的本来就是 `File`，说不出自己在盘上的位置）。内容按块读取并上传；
 *    整份文件无需一次进入渲染层内存或单条控制消息。
 */
import type { Mention } from '@/shared/lib/mention.js';

/** 宿主落盘之后回的东西：一条**工作区内的相对路径**。 */
export interface UploadedFile {
  readonly path: string;
}

/** 把一份文件的**内容**交给宿主。给不出即没有这条能力——界面据此决定摆不摆按钮。 */
export interface UploadFeedback {
  readonly signal: AbortSignal;
  readonly onProgress: (confirmedBytes: number) => void;
  readonly onFinalizing?: () => void;
}

export type UploadFile<T> = (
  file: T,
  feedback?: UploadFeedback,
) => Promise<UploadedFile | undefined>;

/** 把一条**本机路径**交给宿主，由它自己去读。桌面端那条。 */
export type UploadFilePath = (source: string) => Promise<UploadedFile | undefined>;

/**
 * 一次附件上传的结局。**「有话可说」与「没话可说」必须分得开**：
 *
 * - `refused` 是**有一句该摆给用户看的话**：宿主
 *   拒绝时给的那句（挑中的不是普通文件、文件被挪走、落点撞车）。这些原因归同一档
 *   ——对用户而言都是「这次没传上、原因是这个、接下来这么做」。
 * - `failed` 是**连一句话都说不出**：文件读不出来、异常里没有消息。静默不插芯片。
 */
export type AttachOutcome =
  | { readonly kind: 'attached'; readonly mention: Mention }
  | { readonly kind: 'refused'; readonly message: string }
  | { readonly kind: 'failed' };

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
