/** 非原生 Windows 入口可能经批处理展开 %*，含引号或替换符的参数不能交给它解释。 */
export function validateBatchArguments(command: string, args: readonly string[]): void {
  if (process.platform !== 'win32' || /\.(exe|com)$/iu.test(command)) {
    return;
  }
  if (
    /["%!^\r\n\0]/u.test(command) ||
    args.some((arg) => /["%!^\r\n\0]/u.test(arg) || arg.endsWith('\\'))
  ) {
    throw new Error(
      'Windows 批处理入口无法原样传递此参数。请指定 CLI 的原生可执行文件，或使用不含引号、替换符、换行及末尾反斜线的参数。',
    );
  }
}
