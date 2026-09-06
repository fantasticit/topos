import {
  oversizeUploadMessage,
  type AttachOutcome,
  type UploadFile,
  type UploadFilePath,
  type UploadedFile,
} from '@/features/conversation/model/composer/attachments.js';
import { readFileBase64 } from '@/shared/lib/read-file-base64.js';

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
