export interface OnlineUpdateState {
  phase:
    | 'idle'
    | 'checking'
    | 'current'
    | 'available'
    | 'downloading'
    | 'ready'
    | 'installing'
    | 'failed';
  route?: 'signed' | 'package';
  candidate?: { version: string; notes: string; asset?: { name: string } };
  received?: number;
  total?: number;
  path?: string;
  error?: string | undefined;
  errorCode?: string;
  releasePage?: string;
  includePrerelease?: boolean;
  automatic?: boolean;
  idleSupported?: boolean;
}
export function updateProgress(state: OnlineUpdateState): number | undefined {
  return state.total && state.received !== undefined
    ? Math.min(100, Math.floor((state.received / state.total) * 100))
    : undefined;
}
export function updateStatus(state: OnlineUpdateState): string {
  const labels: Record<OnlineUpdateState['phase'], string> = {
    idle: '从项目发行仓库检查此应用的更新。',
    checking: '正在检查更新…',
    current: '当前应用已是最新版本。',
    available: `发现新版本 ${state.candidate?.version ?? ''}`,
    downloading: '正在下载并验证更新…',
    ready:
      state.route === 'signed'
        ? '更新已验证，可重启安装。'
        : '安装包已通过 SHA256 校验，请打开下载目录完成安装。',
    installing: '正在安装更新…',
    failed: state.error ?? '更新未完成，请重新检查。',
  };
  return labels[state.phase];
}
