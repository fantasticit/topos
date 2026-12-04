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
  candidate?: {
    version: string;
    notes: string;
    publishedAt?: number | undefined;
    asset?: { name: string };
  };
  received?: number;
  total?: number;
  path?: string;
  canInstall?: boolean;
  error?: string | undefined;
  errorCode?: string;
  releasePage?: string;
  includePrerelease?: boolean;
  automatic?: boolean;
  idleSupported?: boolean;
  automaticSupported?: boolean;
  dismissedVersion?: string;
}
export function updateProgress(state: OnlineUpdateState): number | undefined {
  return state.total && state.received !== undefined
    ? Math.min(100, Math.floor((state.received / state.total) * 100))
    : undefined;
}
export function canInstallUpdate(state: OnlineUpdateState): boolean {
  return state.phase === 'ready' && (state.route === 'signed' || state.canInstall === true);
}

export function updateStatus(state: OnlineUpdateState): string {
  const labels: Record<OnlineUpdateState['phase'], string> = {
    idle: '从项目发行仓库检查此应用的更新。',
    checking: '正在检查更新…',
    current: '当前应用已是最新版本。',
    available: `发现新版本 ${state.candidate?.version ?? ''}`,
    downloading: '正在下载并验证更新…',
    ready: canInstallUpdate(state)
      ? '更新已验证，重启后将自动完成安装。'
      : '安装包已通过 SHA256 校验，请打开下载目录完成安装。',
    installing: '正在准备安装更新…',
    failed: state.error ?? '更新未完成，请重新检查。',
  };
  return labels[state.phase];
}

/** 只移除首条非空行的重复版本标记，其余发布内容按原字节保留。 */
export function releaseNotes(notes: string, version: string): string {
  const first = /^[^\r\n]*\S[^\r\n]*/mu.exec(notes);
  if (!first) {
    return notes;
  }
  const label = first[0]
    .trim()
    .replace(/^#{1,6}[ \t]+/u, '')
    .replace(/[ \t]+#+$/u, '')
    .replace(/^(\*\*|__)(.*)\1$/u, '$2')
    .replace(/^版本[ \t]*/u, '')
    .replace(/^v/u, '');
  return label === version.replace(/^v/u, '')
    ? notes.slice(0, first.index) + notes.slice(first.index + first[0].length)
    : notes;
}
