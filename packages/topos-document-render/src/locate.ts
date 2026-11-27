/**
 * 找本机的 LibreOffice（design §3.1）。
 *
 * **只做文件存在性 + 可执行检查，不 spawn 登录 shell**（`plugin-external-agent` 的 `cli-paths.ts`
 * 同一条规矩）。宿主事实全部经入参注入，判定本身是纯函数，五档优先级因此能逐条测。
 *
 * ## 显式配置给了就只认它
 *
 * 用户写了 `sofficePath`，那个路径就是唯一答案；它不存在或不可执行时答「配置的路径无效」，
 * **不悄悄换一个**——用户以为自己在用 A，实际跑的是 B，是比找不到更难排查的状态。
 */
import path from 'node:path';

export interface LocateInput {
  readonly platform: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly homedir: string;
  /** 用户级配置里的显式路径；空白视同未配置。 */
  readonly configuredPath?: string | undefined;
  /** 该绝对路径是否存在、是普通文件且可执行。 */
  readonly isExecutable: (file: string) => boolean;
  /** 列目录（只用来展开 `/opt/libreoffice*`）；读不了答空表。 */
  readonly listDir: (dir: string) => readonly string[];
}

export type LocateSource = 'configured' | 'standard' | 'path';

export type LocateResult =
  | { readonly kind: 'found'; readonly executable: string; readonly source: LocateSource }
  | { readonly kind: 'configured-invalid'; readonly path: string; readonly relative?: boolean }
  /** 用户配置文件读不出来——由调用方产出，`locateSoffice` 自己不读配置。 */
  | { readonly kind: 'config-unreadable'; readonly detail: string }
  | { readonly kind: 'not-found' };

/** 壳从 Finder / Dock 起时 `PATH` 里没有它们（design §1.2），所以无条件补上。 */
const EXTRA_POSIX_DIRS = ['/opt/homebrew/bin', '/usr/local/bin'];

function standardCandidates(input: LocateInput): readonly string[] {
  if (input.platform === 'darwin') {
    const inApp = 'LibreOffice.app/Contents/MacOS/soffice';
    return [
      path.posix.join('/Applications', inApp),
      path.posix.join(input.homedir, 'Applications', inApp),
    ];
  }
  if (input.platform === 'win32') {
    const roots = [input.env.ProgramFiles, input.env['ProgramFiles(x86)']].filter(
      (one): one is string => one !== undefined && one.trim() !== '',
    );
    // 控制台入口在前：它会等转换结束，且把 `--version` 打到标准输出（启动阶段，待真机验证）。
    return roots.flatMap((root) =>
      ['soffice.com', 'soffice.exe'].map((exe) =>
        path.win32.join(root, 'LibreOffice', 'program', exe),
      ),
    );
  }
  const opt = input
    .listDir('/opt')
    .filter((entry) => entry.startsWith('libreoffice'))
    // 版本号按数值比：字典序会把 `libreoffice7.6` 排在 `libreoffice24.8` 前面。
    .sort((left, right) => right.localeCompare(left, 'en', { numeric: true }))
    .map((entry) => path.posix.join('/opt', entry, 'program', 'soffice'));
  return ['/usr/lib/libreoffice/program/soffice', ...opt, '/snap/bin/libreoffice'];
}

function pathCandidates(input: LocateInput): readonly string[] {
  const windows = input.platform === 'win32';
  const separator = windows ? ';' : ':';
  const join = windows ? path.win32.join : path.posix.join;
  const names = windows ? ['soffice.com', 'soffice.exe'] : ['soffice', 'libreoffice'];
  const fromPath = (input.env.PATH ?? input.env.Path ?? '')
    .split(separator)
    .filter((dir) => dir.trim() !== '');
  const dirs = windows ? fromPath : [...fromPath, ...EXTRA_POSIX_DIRS];
  return [...new Set(dirs)].flatMap((dir) => names.map((name) => join(dir, name)));
}

/** 五档按序：显式配置 → 平台标准落点 → `PATH`（含两处补充目录）。 */
export function locateSoffice(input: LocateInput): LocateResult {
  const configured = input.configuredPath?.trim();
  if (configured !== undefined && configured !== '') {
    const absolute =
      input.platform === 'win32'
        ? path.win32.isAbsolute(configured)
        : path.posix.isAbsolute(configured);
    if (!absolute) {
      // 相对路径相对谁都说不清（后台服务的工作目录不是用户以为的那个），一律拒绝。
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
