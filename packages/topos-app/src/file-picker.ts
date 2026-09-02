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

export function matchingFiles(
  files: readonly ComposerFile[],
  needle: string,
): readonly ComposerFile[] {
  const query = needle.trim().toLocaleLowerCase();
  if (query === '') {
    return files;
  }
  return files.filter((file) => `${file.name} ${file.id}`.toLocaleLowerCase().includes(query));
}
