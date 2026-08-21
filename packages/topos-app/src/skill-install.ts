/**
 * **上传压缩包装技能：界面这一侧要先说清的三件事。**
 *
 * 「这个后缀认不认」「它会装成什么名字」「是不是撞上已经装过的」——三件事都必须在
 * 把几十 MB base64 发出去**之前**说得出来。传完再报错的代价不是慢，是用户盯着一个
 * 进度条等完了才知道这一趟本来就走不通。
 *
 * **后缀表与基名判定不在本包**：从 `@topos/core/protocol` 引，与真正解压的那一侧
 * （`node/skill-archive.ts`）是同一个函数。这里再抄一份的后果不报错——界面预览
 * `charts`、盘上装出来叫别的；或者界面放行了解压侧当场拒绝的东西。
 */
import { ARCHIVE_SUFFIXES, archiveBaseName, isArchiveFile } from '@topos/core/protocol';

/** 一次安装要发给宿主的东西。**两条来路，落点是同一个**（`<AGENT_HOME>/skills`）。 */
export type SkillInstallRequest =
  | {
      readonly kind: 'archive';
      /** 用户挑的那个文件名。**路径由宿主定**，界面只说得出"这份东西叫什么"。 */
      readonly fileName: string;
      readonly base64Bytes: string;
      readonly force: boolean;
    }
  | {
      readonly kind: 'folder';
      /** 本机上一个已有目录。桌面端从系统选择器里挑（`pickFolderPath`）。 */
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
