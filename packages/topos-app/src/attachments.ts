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

import { humanBytes } from './human-bytes.js';
import type { Mention } from './mention.js';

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
 * 文件内容 → base64。
 *
 * 控制面是 JSON-RPC，塞不下裸字节；base64 是两端都不必再商量的那一种表示。
 * `readAsDataURL` 会带一段 `data:<mime>;base64,` 前缀，这里剥掉——宿主要的是内容，
 * 不是一个自称类型的信封（类型由文件名与它自己的探测说了算）。
 */
export function readFileBase64(file: File): Promise<string | undefined> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const value = typeof reader.result === 'string' ? reader.result : '';
      const comma = value.indexOf(',');
      resolve(comma === -1 ? undefined : value.slice(comma + 1));
    };
    reader.onerror = () => resolve(undefined);
    reader.readAsDataURL(file);
  });
}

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
 * 上传一份文件的**内容**，成了就给出该插进消息的那个 mention。
 *
 * **复用 `file` 这一类**：附件不是第四种东西，它就是工作区里的一份文件，只不过来路
 * 是用户。另造一类的代价是提交、历史 hydrate、投影三处都要各认一遍。
 *
 * 上限那道闸在这里、在 `readFileBase64` **之前**——粘贴、拖放、网页文件框三条入口
 * 都从这里过，闸摆在这一层就是三条各摆一道，且不可能有一条漏掉。
 */
export async function uploadAsMention(
  file: File,
  upload: UploadFile,
  options: { readonly nativePicker: boolean },
): Promise<AttachOutcome> {
  const refused = oversizeUploadMessage(file.name, file.size, options.nativePicker);
  if (refused !== undefined) {
    return { kind: 'refused', message: refused };
  }
  const bytes = await readFileBase64(file);
  if (bytes === undefined) {
    return { kind: 'failed' };
  }
  return handedTo(async () => upload(file.name, bytes));
}

/**
 * 把一条**本机路径**交给宿主，成了就给出该插进消息的那个 mention。
 *
 * 没有上限：这条路上内容根本不经过渲染层，也不经过控制面的那一帧。
 * 芯片上写的是**宿主落盘后**那个名字（见 `savedNameOf`），不是用户挑的那条路径的
 * 最后一段——两者会因为同名加后缀或字符消毒而不同，而屏幕上只该出现盘上真有的那个。
 */
export async function uploadPathAsMention(
  source: string,
  upload: UploadFilePath,
): Promise<AttachOutcome> {
  return handedTo(async () => upload(source));
}

/**
 * 交给宿主，把它的回答（或它的拒绝）翻成一个结局。
 *
 * ## 宿主抛的那句话必须原样往上走
 *
 * 这里此前是 `.catch(() => undefined)`，于是宿主专门为用户写的那几句
 * （`uploads.ts` 的 `requireRegularFile` 与 `failUnnamable`）**一句都到不了屏幕上**。
 * 走路径那条尤其要命，它新增了三种用户在正常操作里真会撞上的失败：
 *
 *  - macOS 上挑了 `Safari.app`——原生面板不加过滤器时照样让人选中，而它在 POSIX
 *    层是个目录；
 *  - 挑完到落盘之间文件被挪走或改名；
 *  - 落点撞车（`COPYFILE_EXCL`）。
 *
 * 咽掉之后用户看到的是「选了文件、没有芯片、没有报错、按钮闪了一下」——他会再点
 * 一次，然后再一次。这正是 `AttachRefusal` 头注释里判过死刑的那个形态。
 * 与 `SkillInstaller` 同一条裁决：**宿主那句话是写给用户的，包一层通用话等于把
 * 唯一有用的部分删掉。**
 *
 * 说不出一句人话的异常（网络断了那种）仍旧退回 `failed`：摆一句空白的警告条，
 * 比不摆更让人摸不着头脑。
 */
async function handedTo(call: () => Promise<UploadedFile | undefined>): Promise<AttachOutcome> {
  try {
    return mentionOf(await call());
  } catch (error) {
    const message = userMessageOf(error);
    return message === undefined ? { kind: 'failed' } : { kind: 'refused', message };
  }
}

/** 异常里那句能摆给用户看的话；没有就 `undefined`（别把 `[object Object]` 贴上去）。 */
function userMessageOf(error: unknown): string | undefined {
  if (error instanceof Error) {
    return error.message.trim() === '' ? undefined : error.message;
  }
  if (typeof error === 'string') {
    return error.trim() === '' ? undefined : error;
  }
  return undefined;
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

/**
 * 宿主回来的落点 → 芯片。**没落成就不插**：插了就是在消息里说一份并不存在的文件，
 * 而模型会照着那条路径去读，然后拿到一个它无从解释的错误。
 */
function mentionOf(saved: UploadedFile | undefined): AttachOutcome {
  if (saved === undefined || saved.path === '') {
    return { kind: 'failed' };
  }
  return {
    kind: 'attached',
    mention: { kind: 'file', id: saved.path, label: savedNameOf(saved.path) },
  };
}

/**
 * 芯片上写哪个名字：**宿主真正落盘的那个，不是用户挑的那个。**
 *
 * 两者会不一样，而且是宿主有意为之：同名不覆盖会加后缀（`报告-2.md`），文件名里两个
 * 平台不待见的字符会被换成 `_`（`uploads.ts` 的 `uploadNameOf`）。
 *
 * 用原名当标签的后果是**用户在三处看到三个名字，一个正确的都没有**：芯片上是他挑的
 * 那个、消息里是被 mention 文法剥过的那个、盘上是宿主改过的那个。他下次打开 `@`
 * 会看到一个自己没起过的名字，而中间没有任何一处说过发生了什么。
 *
 * 取 `saved.path` 的最后一段就三处一致了——**它也正是 `@` 选择器里那一行显示的名字**
 * （宿主的 `workspace-files.ts` 回的 `name` 就是这一段）。
 *
 * **合并两条分支时 `mentionOf` 的 `label` 入参因此没了**：两条上传路各自算过一个
 * 「用户那边的名字」（网页路是 `file.name`、路径路是本机路径的最后一段），而这条裁决
 * 说的正是那两个都不该上屏。留着它就是留一个没有消费者的参数。
 */
function savedNameOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash === -1 ? path : path.slice(slash + 1);
}
