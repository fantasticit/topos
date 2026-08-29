export interface ComposerFile {
  readonly id: string;
  readonly name: string;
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
