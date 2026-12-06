/**
 * 找本机的 Chromium 系浏览器（Chrome、Chromium、Edge、Brave）。
 *
 * **只做「存在 + 普通文件 + 可执行」检查，不起登录 shell**：登录 shell 会跑用户的启动脚本，
 * 慢且副作用不可控。宿主事实全部经入参注入，判定是纯函数，三档优先级因此能逐条测。
 *
 * 显式配置给了就只认它：它不可用时答「配置的路径不可用」，**不悄悄换一个**——用户以为在用 A、
 * 实际跑的是 B，比找不到更难排查。
 *
 * 候选只列各家安装器的标准落点（macOS 的 `/Applications` 与 `~/Applications`，Windows 的
 * ProgramFiles 两处与用户级的 LOCALAPPDATA）与 PATH 上的常见可执行名。顺序固定为 Chrome →
 * Chromium → Edge → Brave：已装 Chrome 的用户行为不变，只装了后两者的用户也能直接用。其余
 * Chromium 系浏览器由用户在设置里填写路径。
 */
import path from 'node:path';

export interface LocateInput {
  readonly platform: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly homedir: string;
  /** 用户在设置里填的路径；空白视同未配置（自动查找）。 */
  readonly configuredPath?: string | undefined;
  /** 该绝对路径是否存在、是普通文件且可执行。 */
  readonly isExecutable: (file: string) => boolean;
}

export type LocateSource = 'configured' | 'standard' | 'path';

export type LocateResult =
  | { readonly kind: 'found'; readonly executable: string; readonly source: LocateSource }
  | { readonly kind: 'configured-invalid'; readonly path: string; readonly relative?: boolean }
  | { readonly kind: 'not-found' };

/** 壳从 Finder / Dock 起时 `PATH` 里没有它们，所以无条件补上。 */
const EXTRA_POSIX_DIRS = ['/opt/homebrew/bin', '/usr/local/bin'];

const MAC_BUNDLES = [
  'Google Chrome.app/Contents/MacOS/Google Chrome',
  'Chromium.app/Contents/MacOS/Chromium',
  'Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  'Brave Browser.app/Contents/MacOS/Brave Browser',
];

/** Windows 安装目录下的相对位置，顺序与 macOS 一致。 */
const WINDOWS_INSTALLS = [
  ['Google', 'Chrome', 'Application', 'chrome.exe'],
  ['Microsoft', 'Edge', 'Application', 'msedge.exe'],
  ['BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'],
] as const;

function standardCandidates(input: LocateInput): readonly string[] {
  if (input.platform === 'darwin') {
    return MAC_BUNDLES.flatMap((bundle) => [
      path.posix.join('/Applications', bundle),
      path.posix.join(input.homedir, 'Applications', bundle),
    ]);
  }
  if (input.platform === 'win32') {
    const roots = [
      input.env.ProgramFiles,
      input.env['ProgramFiles(x86)'],
      input.env.LOCALAPPDATA,
    ].filter((one): one is string => one !== undefined && one.trim() !== '');
    return WINDOWS_INSTALLS.flatMap((parts) =>
      roots.map((root) => path.win32.join(root, ...parts)),
    );
  }
  return ['/usr/bin/google-chrome', '/usr/bin/chromium'];
}

function pathCandidates(input: LocateInput): readonly string[] {
  const windows = input.platform === 'win32';
  const separator = windows ? ';' : ':';
  const join = windows ? path.win32.join : path.posix.join;
  const names = windows ? ['chrome.exe'] : ['google-chrome', 'chromium', 'chromium-browser'];
  const fromPath = (input.env.PATH ?? input.env.Path ?? '')
    .split(separator)
    .filter((dir) => dir.trim() !== '');
  const dirs = windows ? fromPath : [...fromPath, ...EXTRA_POSIX_DIRS];
  return [...new Set(dirs)].flatMap((dir) => names.map((name) => join(dir, name)));
}

export function isAbsoluteFor(platform: string, file: string): boolean {
  return platform === 'win32' ? path.win32.isAbsolute(file) : path.posix.isAbsolute(file);
}

/** 三档按序：显式配置 → 平台标准落点 → `PATH`（POSIX 含两处补充目录）。 */
export function locateBrowser(input: LocateInput): LocateResult {
  const configured = input.configuredPath?.trim();
  if (configured !== undefined && configured !== '') {
    if (!isAbsoluteFor(input.platform, configured)) {
      // 相对路径相对谁都说不清（后台进程的工作目录不是用户以为的那个），一律拒绝。
      return { kind: 'configured-invalid', path: configured, relative: true };
    }
    return input.isExecutable(configured)
      ? { kind: 'found', executable: configured, source: 'configured' }
      : { kind: 'configured-invalid', path: configured };
  }
  for (const candidate of standardCandidates(input)) {
    if (input.isExecutable(candidate)) {
      return { kind: 'found', executable: candidate, source: 'standard' };
    }
  }
  for (const candidate of pathCandidates(input)) {
    if (input.isExecutable(candidate)) {
      return { kind: 'found', executable: candidate, source: 'path' };
    }
  }
  return { kind: 'not-found' };
}

/**
 * 给用户看的浏览器名：按可执行文件路径认 Edge / Brave / Chromium / Google Chrome；都不像
 * （用户手填了别的 Chromium 系浏览器）时用文件名本身，不替它冒认成 Chrome。
 */
export function browserNameOf(executable: string): string {
  const lower = executable.toLowerCase();
  if (lower.includes('microsoft edge') || lower.endsWith('msedge.exe')) {
    return 'Microsoft Edge';
  }
  if (lower.includes('brave')) {
    return 'Brave';
  }
  if (lower.includes('chromium')) {
    return 'Chromium';
  }
  if (lower.includes('chrome')) {
    return 'Google Chrome';
  }
  const base = path.win32.basename(path.posix.basename(executable));
  return base.replace(/\.exe$/iu, '');
}
