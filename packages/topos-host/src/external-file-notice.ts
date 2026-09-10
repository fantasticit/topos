/**
 * 预览没生成时**告诉用户的那句话**。
 *
 * 从前这里是 `文件预览未生成：${String(error)}`，屏幕上出现的是
 * 「文件预览未生成：Error: 外部执行引用的文件不在本次任务目录中。」——`Error:` 是
 * `String(error)` 的产物，「本次任务目录」是内部概念，用户手上没有这个词。按
 * `rules/user-facing-copy.md` 的判据：一个第一次打开这个产品的人读完，**不知道下一步
 * 该做什么**。
 *
 * 这里的每一句都按三段式写：发生了什么 / 为什么 / 接下来做什么。
 */

/** 认领范围之外。**独立成类**，好让文案层认得出它，而不是去匹配错误正文。 */
export class ExternalFileOutOfScopeError extends Error {
  constructor(readonly file: string) {
    super(`外部执行引用的文件不在授权目录范围内：${file}`);
    this.name = 'ExternalFileOutOfScopeError';
  }
}

/** 超过预览上限。 */
export class ExternalFileTooLargeError extends Error {
  constructor(
    readonly file: string,
    readonly limitMiB: number,
  ) {
    super(`文件超过 ${limitMiB} MB：${file}`);
    this.name = 'ExternalFileTooLargeError';
  }
}

function leafOf(file: string): string {
  return file.split(/[\\/]/u).filter(Boolean).at(-1) ?? file;
}

function reasonOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.replace(/^Error:\s*/u, '').trim();
}

export function externalFileNoticeOf(file: string, error: unknown): string {
  const leaf = leafOf(file);
  if (error instanceof ExternalFileOutOfScopeError) {
    return (
      `未生成「${leaf}」的预览：该文件不在您为这位 Agent 授权的可访问目录范围内。` +
      '如需在对话中预览它，请打开「Agent 协作」页，在这位 Agent 的档案里把它所在的目录' +
      '填进「额外可访问目录」，然后重新执行本次任务。'
    );
  }
  if (error instanceof ExternalFileTooLargeError) {
    return (
      `未生成「${leaf}」的预览：文件超过 ${error.limitMiB} MB，超出对话内预览的上限。` +
      '请在文件所在目录中直接打开它查看。'
    );
  }
  return (
    `未生成「${leaf}」的预览：读取该文件时出错（${reasonOf(error)}）。` +
    '请确认该文件仍然存在且可读，然后让这位 Agent 重新执行这一步。'
  );
}
