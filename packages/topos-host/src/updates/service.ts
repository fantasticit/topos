import { UpdateFailure, type UpdateErrorCode } from './failure.js';
import { readFile } from 'node:fs/promises';
import type { ToposHost } from '../host.js';
import { onlyKeys } from '../local-document.js';
import { compareVersions, selectRelease, type ReleaseCandidate } from './releases.js';
import { boundedText, downloadRelease, releaseResponse, type ReleaseFetch } from './download.js';
export interface ReleaseUpdateState {
  updaterPublished?: boolean;
  errorCode?: UpdateErrorCode | undefined;
  releasePage?: string;
  phase: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'failed';
  candidate?: ReleaseCandidate | undefined;
  received?: number | undefined;
  total?: number | undefined;
  path?: string | undefined;
  sha256?: string | undefined;
  error?: string | undefined;
}
export interface ReleaseUpdateOptions {
  repositoryUrl: string;
  releaseRepository?: string;
  version: string;
  platform: string;
  arch: string;
  downloadDirectory: string;
  fetch: ReleaseFetch;
}
export function createReleaseUpdateService(options: ReleaseUpdateOptions) {
  const repository = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/?$/.exec(
    options.releaseRepository ?? options.repositoryUrl,
  );
  if (!repository) {
    throw new Error('发行仓库地址无效，请检查分发配置。');
  }
  const releasePage = `https://github.com/${repository[1]}/${repository[2]}/releases`;
  let state: ReleaseUpdateState = { phase: 'idle' };
  let includePrerelease = false;
  let pending: Promise<void> | undefined;
  const fail = (reason: unknown) => {
    state = {
      ...state,
      phase: 'failed',
      path: undefined,
      sha256: undefined,
      error: updateFailure(reason),
      errorCode: reason instanceof UpdateFailure ? reason.code : undefined,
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
    read: () => ({ ...state, releasePage }),
    settled: async () => {
      await pending;
      return { ...state, releasePage };
    },
    check(beta: boolean, windowsPortable = false, retry = false) {
      if (pending || (!retry && state.phase === 'ready' && beta === includePrerelease)) {
        return { ...state, releasePage };
      }
      includePrerelease = beta;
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
          windowsPortable,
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
          throw new UpdateFailure(
            'no-platform-asset',
            '新版本尚无适用于此系统的安装包，请打开发布页查看其他安装方式，或联系管理员。',
          );
        }
        if (!candidate.checksums) {
          throw new UpdateFailure(
            'verification',
            '新版本缺少 SHA256 校验清单，请打开发布页或联系管理员。',
          );
        }
      });
      return { ...state, releasePage };
    },
    download() {
      if (pending || state.phase !== 'available' || !state.candidate) {
        return { ...state, releasePage };
      }
      const candidate = state.candidate;
      state = { phase: 'downloading', candidate, received: 0, total: candidate.asset?.size };
      start(async () => {
        const verified = await downloadRelease(
          options.fetch,
          candidate,
          options.downloadDirectory,
          (received, total) => {
            state = { ...state, received, total };
          },
        );
        state = { ...state, phase: 'ready', ...verified };
      });
      return { ...state, releasePage };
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
    releaseRepository?: string;
  };
  const version = process.env.TOPOS_DESKTOP_VERSION;
  const downloadDirectory = process.env.TOPOS_DOWNLOAD_DIRECTORY;
  if (!version || !downloadDirectory) {
    throw new Error('在线更新仅在桌面应用中可用，请打开桌面应用后重试。');
  }
  return createReleaseUpdateService({
    repositoryUrl: brand.repositoryUrl,
    ...(brand.releaseRepository ? { releaseRepository: brand.releaseRepository } : {}),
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
  onlyKeys(params, operation === 'check' ? ['includePrerelease', 'windowsPortable', 'retry'] : []);
  const service = await serviceOf(host);
  if (operation === 'check') {
    return service.check(
      params.includePrerelease === true,
      params.windowsPortable === true,
      params.retry === true,
    );
  }
  return operation === 'download' ? service.download() : service.read();
}

function updateFailure(reason: unknown): string {
  if (reason instanceof UpdateFailure) {
    return reason.message;
  }
  if (reason instanceof SyntaxError) {
    return '更新服务返回的数据无法解析，请稍后重新检查。';
  }
  if (typeof reason === 'object' && reason !== null && 'code' in reason) {
    return '下载目录不可写或空间不足，请检查系统下载目录后重新检查。';
  }
  return reason instanceof Error ? reason.message : '更新未完成，请检查网络后重试。';
}
