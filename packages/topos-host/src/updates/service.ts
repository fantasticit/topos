import { readFile } from 'node:fs/promises';
import type { ToposHost } from '../host.js';
import { onlyKeys } from '../local-document.js';
import { compareVersions, selectRelease, type ReleaseCandidate } from './releases.js';
import { boundedText, downloadRelease, releaseResponse, type ReleaseFetch } from './download.js';
export interface ReleaseUpdateState {
  updaterPublished?: boolean;
  phase: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'failed';
  candidate?: ReleaseCandidate | undefined;
  received?: number | undefined;
  total?: number | undefined;
  path?: string | undefined;
  error?: string | undefined;
}
export interface ReleaseUpdateOptions {
  repositoryUrl: string;
  version: string;
  platform: string;
  arch: string;
  downloadDirectory: string;
  fetch: ReleaseFetch;
}
export function createReleaseUpdateService(options: ReleaseUpdateOptions) {
  const repository = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/?$/.exec(options.repositoryUrl);
  if (!repository) {
    throw new Error('发行仓库地址无效，请检查分发配置。');
  }
  let state: ReleaseUpdateState = { phase: 'idle' };
  let pending: Promise<void> | undefined;
  const fail = (reason: unknown) => {
    state = {
      ...state,
      phase: 'failed',
      path: undefined,
      error: updateFailure(reason),
    };
  };
  const start = (operation: () => Promise<void>) => {
    pending = operation()
      .catch(fail)
      .finally(() => {
        pending = undefined;
      });
  };
  return {
    read: () => ({ ...state }),
    settled: async () => {
      await pending;
      return { ...state };
    },
    check(beta: boolean) {
      if (pending) {
        return { ...state };
      }
      state = { phase: 'checking' };
      start(async () => {
        const response = await releaseResponse(
          options.fetch,
          `https://api.github.com/repos/${repository[1]}/${repository[2]}/releases${beta ? '?per_page=100' : '/latest'}`,
        );
        const raw: unknown = JSON.parse(await boundedText(response, 4 * 1024 * 1024));
        const candidate = selectRelease(
          Array.isArray(raw) ? raw : [raw],
          options.platform,
          options.arch,
          beta,
        );
        if (!candidate) {
          throw new Error('当前仓库尚无可用发行版本，请稍后重新检查。');
        }
        if (compareVersions(candidate.version, options.version) <= 0) {
          state = { phase: 'current', updaterPublished: candidate.hasUpdater };
          return;
        }
        state = { phase: 'available', candidate };
        if (!candidate.asset) {
          throw new Error('新版本尚无适用于此系统的安装包，请稍后重新检查。');
        }
        if (!candidate.checksums) {
          throw new Error('新版本缺少 SHA256 校验清单，请稍后重新检查。');
        }
      });
      return { ...state };
    },
    download() {
      if (pending || state.phase !== 'available' || !state.candidate) {
        return { ...state };
      }
      const candidate = state.candidate;
      state = { phase: 'downloading', candidate, received: 0, total: candidate.asset?.size };
      start(async () => {
        const path = await downloadRelease(
          options.fetch,
          candidate,
          options.downloadDirectory,
          (received, total) => {
            state = { ...state, received, total };
          },
        );
        state = { ...state, phase: 'ready', path };
      });
      return { ...state };
    },
  };
}
type Service = ReturnType<typeof createReleaseUpdateService>;
const services = new WeakMap<ToposHost, Promise<Service>>();
async function serviceOf(host: ToposHost): Promise<Service> {
  let service = services.get(host);
  if (!service) {
    service = loadService();
    services.set(host, service);
    void service.catch(() => services.delete(host));
  }
  return service;
}
async function loadService() {
  const path = import.meta.url.endsWith('/src/updates/service.ts')
    ? '../../../../distribution/topos-brand.json'
    : '../distribution-brand.json';
  const brand = JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8')) as {
    repositoryUrl: string;
  };
  const version = process.env.TOPOS_DESKTOP_VERSION;
  const downloadDirectory = process.env.TOPOS_DOWNLOAD_DIRECTORY;
  if (!version || !downloadDirectory) {
    throw new Error('在线更新仅在桌面应用中可用，请打开桌面应用后重试。');
  }
  return createReleaseUpdateService({
    repositoryUrl: brand.repositoryUrl,
    version,
    downloadDirectory,
    platform: process.platform,
    arch: process.arch,
    fetch: (url, init) => fetch(url, init),
  });
}
export async function releaseUpdateCall(
  host: ToposHost,
  operation: 'read' | 'check' | 'download',
  params: Record<string, unknown>,
) {
  onlyKeys(params, operation === 'check' ? ['includePrerelease'] : []);
  const service = await serviceOf(host);
  if (operation === 'check') {
    return service.check(params.includePrerelease === true);
  }
  return operation === 'download' ? service.download() : service.read();
}

function updateFailure(reason: unknown): string {
  if (reason instanceof SyntaxError) {
    return '更新服务返回的数据无法解析，请稍后重新检查。';
  }
  if (typeof reason === 'object' && reason !== null && 'code' in reason) {
    return '下载目录不可写或空间不足，请检查系统下载目录后重新检查。';
  }
  return reason instanceof Error ? reason.message : '更新未完成，请检查网络后重试。';
}
