/**
 * **上传压缩包装技能：界面这一侧要先说清的四件事。**
 *
 * 「这个后缀认不认」「它会装成什么名字」「是不是撞上已经装过的」「内联传得下吗」
 * ——四件事都必须在把几十 MB base64 发出去**之前**说得出来。传完再报错的代价不是慢，
 * 是用户盯着一个进度条等完了才知道这一趟本来就走不通；而第四件更狠：超限那一下
 * 会把整条控制面撑断，界面跟着掉线。
 *
 * **后缀表与基名判定不在本包**：从 `@topos/core/protocol` 引，与真正解压的那一侧
 * （`node/skill-archive.ts`）是同一个函数。这里再抄一份的后果不报错——界面预览
 * `charts`、盘上装出来叫别的；或者界面放行了解压侧当场拒绝的东西。
 */
import {
  ARCHIVE_SUFFIXES,
  archiveBaseName,
  isArchiveFile,
  maxInlineUploadBytes,
} from '@topos/core/protocol';

/**
 * 一次安装要发给宿主的东西。**两条来路，落点是同一个**（`<AGENT_HOME>/skills`）。
 *
 * 两条不是并列的：**有路径就走路径**。`path` 那条把一条盘上的位置交给宿主，
 * 内容一个字节都不进内存；`archive` 那条是**没有原生对话框时的回退**——webview
 * 里的 `File` 说不出自己在哪，只能把内容整个读出来编码传过去。
 */
export type SkillInstallRequest =
  | {
      readonly kind: 'archive';
      /** 用户挑的那个文件名。**路径由宿主定**，界面只说得出"这份东西叫什么"。 */
      readonly fileName: string;
      readonly base64Bytes: string;
      readonly force: boolean;
    }
  | {
      readonly kind: 'path';
      /**
       * 本机上一条已有的路径：**目录或压缩包都行**。
       *
       * 宿主那一侧 `installSkills` 的 `fetchSource` 本来就两种都认（是目录就直接用，
       * 是文件就先解到临时目录）——所以这一条不必为压缩包再开一条 RPC。
       */
      readonly source: string;
      readonly force: boolean;
    };

/** 装一份技能，回装上了哪几个。**失败一律抛**，消息原样给用户。 */
export type InstallSkill = (request: SkillInstallRequest) => Promise<readonly string[]>;

/** 选中一份压缩包之后能说出来的东西。 */
export interface ArchivePlan {
  /** 缺省技能名。包里若把正文放在子目录里，真正装出来的可能不止这一个。 */
  readonly skillName: string;
  /** 撞上已经装过的同名技能。**撞了就必须让用户明确点头**，见 `SkillInstaller`。 */
  readonly clash: boolean;
}

/**
 * 这份文件能不能装。**不认得就给不出计划**——界面据此当场拒，一个字节都不发。
 *
 * `installed` 是界面手上那份已装清单（`skill.list` 回的）。它只盖得住"正文在包顶层"
 * 那一种形态；包里带一批技能时撞名要等宿主拒绝，那句话会原样摆给用户。
 * 这不是漏判，是**界面本来就不知道包里有什么**——没解压之前谁都不知道。
 */
export function archivePlanOf(
  fileName: string,
  installed: readonly string[],
): ArchivePlan | undefined {
  if (!isArchiveFile(fileName)) {
    return undefined;
  }
  const skillName = archiveBaseName(fileName);
  return { skillName, clash: installed.includes(skillName) };
}

/**
 * 拒绝的那句话。**把支持的每一种都列出来**：只说"不支持"等于让用户去猜，
 * 而后缀表跟着 `ARCHIVE_SUFFIXES` 走，加一种格式时这句话自己就更新了。
 */
export function unsupportedArchiveMessage(fileName: string): string {
  return `${fileName} 不是受支持的压缩包：仅支持 ${ARCHIVE_SUFFIXES.join(' / ')}。若为技能目录，请改用「选择目录」。`;
}

/**
 * 内联上传装不下时的那句话；装得下就 `undefined`。
 *
 * **这条只发生在网页里。** 桌面端选压缩包走原生对话框拿路径（`pick-archive.ts`），
 * 与包多大无关；只有拿不到路径、退回 `<input type="file">` 时才要把内容塞进
 * 控制面，而控制面一条消息有上限。
 *
 * 为什么非拦不可：收的那一侧超限时**关掉整条连接**，而控制面是页面唯一那条——
 * 断了不只是这次安装失败，是整个界面掉线重连。用户传个大点的包属于良性操作，
 * 不该付这个代价。
 *
 * 判据用 `file.size`，**在读内容之前**：读完再说的话，那几十 MB 已经进过一次内存了。
 */
export function oversizeArchiveMessage(fileName: string, size: number): string | undefined {
  const limit = maxInlineUploadBytes();
  if (size <= limit) {
    return undefined;
  }
  const mb = (bytes: number): string => (bytes / (1024 * 1024)).toFixed(0);
  return (
    `${fileName} 有 ${mb(size)} MB，超过网页版的上传上限 ${mb(limit)} MB。` +
    '桌面版可直接选择该压缩包，不受此上限；或先将其解压，再改用「选择目录」安装。'
  );
}
