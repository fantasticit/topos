import { DEFAULT_UPLOADS_DIRNAME } from '@topos/core/protocol';

/**
 * 这一行候选打哪儿来。
 *
 * **两类必须分得开**：`workspace` 是用户自己放进工作区 `uploads/` 的输入，`session`
 * 是模型在这条会话里产出的东西。用户挑之前得看得出区别（分组画在 `FilePicker` 上），
 * 而「哪一类不受会话过滤」这条规矩住在 `workspace-files.ts`。
 */
export type ComposerFileOrigin = 'workspace' | 'session';

export interface ComposerFile {
  readonly id: string;
  readonly name: string;
  readonly origin: ComposerFileOrigin;
}

/** 光标前正在输入的文件引用；行为与 `/` 的 needle 一致。 */
export function fileNeedle(draft: string): string | undefined {
  /* 已插入的 `@file{...}` / `@skill{...}` 是完整 mention，不得被重新识别成搜索针。 */
  return /(?:^|\s)@([^@\s{}]*)$/u.exec(draft)?.[1];
}

/**
 * 一行候选里**参与匹配**的那些字。
 *
 * **目录前缀不参与。** 工作区文件的标识全部以 `uploads/` 打头，把整条标识丢进去匹配的
 * 后果是：`@u`、`@l`、`@o`、`@s`、`@d`、`@p` 这六个字母里随便一个都命中**每一份**工作区
 * 文件——而用户敲下第一个字母正是想把清单缩小。剩下的那一段（子目录 + 文件名）仍然参与，
 * 所以 `@照片` 照样找得到 `uploads/照片/封面.png`。
 */
function haystackOf(file: ComposerFile): string {
  const withoutPrefix = file.id.startsWith(UPLOADS_PREFIX)
    ? file.id.slice(UPLOADS_PREFIX.length)
    : file.id;
  return `${file.name} ${withoutPrefix}`.toLocaleLowerCase();
}

/** 与 `DEFAULT_UPLOADS_DIRNAME` 对应的那一段前缀。宿主回的路径一律以它打头。 */
const UPLOADS_PREFIX = `${DEFAULT_UPLOADS_DIRNAME}/`;

export function matchingFiles(
  files: readonly ComposerFile[],
  needle: string,
): readonly ComposerFile[] {
  const query = needle.trim().toLocaleLowerCase();
  if (query === '') {
    return files;
  }
  return files.filter((file) => haystackOf(file).includes(query));
}
