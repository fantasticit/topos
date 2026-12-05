export const CHATGPT_CODEX_DIRECTORY =
  '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS';

export const CHATGPT_CODEX_EXECUTABLE = `${CHATGPT_CODEX_DIRECTORY}/codex`;

/**
 * 命令（裸名或任一平台的路径）对应的程序名：取最后一段、去掉扩展名、转小写。本插件认程序
 * 只走这一处，私有配置目录、专有安装目录与检查请求的程序标识口径一致。
 */
export function programNameOf(command: string): string {
  const base = command.split(/[\\/]/u).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return (dot > 0 ? base.slice(0, dot) : base).toLowerCase();
}

export function isCodexCommand(command: string): boolean {
  return programNameOf(command) === 'codex';
}

/**
 * 申请授权时依次交给平台预览的命令：先是档案里的命令；系统里找不到 `codex` 时退到 ChatGPT
 * 桌面版随包分发的那一份。界面申请授权与检查判断「能否重新授权」共用这份次序。
 */
export function grantCommandsOf(provider: string, command: string): readonly string[] {
  return provider === 'codex' && command === 'codex'
    ? [command, CHATGPT_CODEX_EXECUTABLE]
    : [command];
}
