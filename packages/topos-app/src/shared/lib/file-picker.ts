import { DEFAULT_UPLOADS_DIRNAME, rankFileMatches } from '@topos/core/protocol';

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
  /* 已插入的 `@file{...}` / `@expert{...}` 是完整 mention，不得被重新识别成搜索针。 */
  return /(?:^|\s)@([^@\s{}]*)$/u.exec(draft)?.[1];
}

/**
 * 一行候选里**参与匹配**的名字与路径。
 *
 * **`uploads/` 前缀不参与。** 上传文件的标识全部以它打头，把整条标识丢进去匹配的
 * 后果是：`@u`、`@l`、`@o`、`@s`、`@d`、`@p` 这六个字母里随便一个都命中**每一份**上传
 * 文件——而用户敲下第一个字母正是想把清单缩小。剩下的那一段（子目录 + 文件名）仍然参与，
 * 所以 `@照片` 照样找得到 `uploads/照片/封面.png`。
 */
function subjectOf(file: ComposerFile): { name: string; path: string } {
  return { name: file.name, path: withoutUploadsPrefix(file.id) };
}

/** 选择器按来源分组画（`FilePicker`），键盘上下走的次序必须与画出来的次序一致。 */
const ORIGIN_ORDER: Readonly<Record<ComposerFileOrigin, number>> = { workspace: 0, session: 1 };

/** 与 `DEFAULT_UPLOADS_DIRNAME` 对应的那一段前缀。宿主回的路径一律以它打头。 */
const UPLOADS_PREFIX = `${DEFAULT_UPLOADS_DIRNAME}/`;

/** **只剥一层**：真有个子目录也叫 `uploads` 时，里层那一段仍然参与匹配。 */
function withoutUploadsPrefix(value: string): string {
  return value.startsWith(UPLOADS_PREFIX) ? value.slice(UPLOADS_PREFIX.length) : value;
}

export function matchingFiles(
  files: readonly ComposerFile[],
  needle: string,
): readonly ComposerFile[] {
  /*
   * **针也要剥一次同样的前缀，两个方向必须对齐。**
   *
   * 选择器每一行的副标题原样画着整条路径（`uploads/报告.md`），而「照着屏幕上看到的
   * 那串字敲一遍」是最自然的用法之一——上传回执给用户看的也正是这种带前缀的路径。
   * 只剥草堆不剥针的话，`@uploads/报告.md` 会**一行都匹配不到**，落进「没有匹配的
   * 文件」空态：屏幕上明明摆着那一行，照着它敲反而找不到。
   */
  const query = withoutUploadsPrefix(needle.trim());
  if (query === '') {
    return files;
  }
  // 模糊匹配并按相关度排（判据与宿主检索同一份），再按来源稳定分组。
  return rankFileMatches(files, query, subjectOf).sort(
    (left, right) => ORIGIN_ORDER[left.origin] - ORIGIN_ORDER[right.origin],
  );
}
