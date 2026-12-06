/**
 * 把工具接进一次运行：从运行上下文取会话与用户，给工具备好该用户的内核。
 *
 * - 会话：内核按会话隔离标签页，用的就是这次运行所在会话的标识。
 * - 资料目录：在本插件的用户数据目录之下，每个用户一份；设置（浏览器程序路径）也在那里。
 * - 浏览器程序：设置里填了就只认它，否则自动查找。判据与就绪自报是同一个侦测器。
 *
 * 内核按用户记在 `browserKernels`，连同它用的程序路径。每次取用都按此刻生效的路径去取：
 * 路径没变沿用同一个内核，变了（改了设置、重新检测到别的浏览器）就关掉原来的浏览器另建。
 */
import path from 'node:path';
import type { ProcessContext, ToolExtension } from '@topos/core';
import { sensitiveRefs, type SensitiveRefs } from './authority/sensitive-refs.js';
import { livePause, type LivePause } from './authority/live-pause.js';
import { sessionSites, type SessionSites } from './authority/session-sites.js';
import { sitePolicies, type SitePolicies } from './authority/site-policies.js';
import { createBrowserDetector, type BrowserDetector, type BrowserStatus } from './detect.js';
import { browserKernels, type KernelRegistry } from './kernel-registry.js';
import { createLocalBrowserKernel, type LocalKernelInput } from './kernel/index.js';
import type { BrowserKernel } from './kernel/types.js';
import { createBrowserSettings } from './settings.js';
import { createBrowserTool, type KernelAccess } from './tool/browser-tool.js';
import { handoffBrake, handoffTimeout, type HandoffBrake } from './tool/handoff.js';

/** 清单 `declares.storage` 里声明的那个数据目录名。 */
export const DATA_DIR_NAME = 'browser-automation';

/** 本插件进程内唯一的侦测器：工具与就绪自报共用它记下的启动检测结果。 */
export const browserDetector = createBrowserDetector();

export interface BrowserRuntimeDeps {
  readonly detector: BrowserDetector;
  readonly kernels: KernelRegistry;
  readonly sites: SessionSites;
  readonly sensitive: SensitiveRefs;
  readonly brake: HandoffBrake;
  /** 每次接管的等待时限信号；缺省 8 分钟。 */
  readonly handoffDeadline: () => AbortSignal;
  readonly createKernel: (input: LocalKernelInput) => BrowserKernel;
  /** 各用户此刻生效的网站访问审批（U33）。 */
  readonly policies: SitePolicies;
  /** 用户在实时画面上暂停的会话（U30）。 */
  readonly pause: LivePause;
}

const DEFAULT_DEPS: BrowserRuntimeDeps = {
  pause: livePause,
  policies: sitePolicies,
  detector: browserDetector,
  kernels: browserKernels,
  sites: sessionSites,
  sensitive: sensitiveRefs,
  brake: handoffBrake,
  handoffDeadline: handoffTimeout,
  createKernel: createLocalBrowserKernel,
};

function dataDirOf(runtime: ProcessContext, userId: string): string {
  return runtime.layout.user(userId).dataDir(DATA_DIR_NAME);
}

/** 该用户的设置（浏览器程序路径），存在本插件的用户数据目录里。 */
export function browserSettingsOf(runtime: ProcessContext, userId: string) {
  return createBrowserSettings(runtime.storage.createDocStore(dataDirOf(runtime, userId)));
}

/** 该用户此刻能用的浏览器：读设置里的路径，再问侦测器。 */
export async function browserStatusOf(
  runtime: ProcessContext,
  userId: string,
  detector: BrowserDetector,
): Promise<BrowserStatus> {
  return detector.status((await browserSettingsOf(runtime, userId).read()).executable);
}

export function runtimeDepsOf(overrides: Partial<BrowserRuntimeDeps> = {}): BrowserRuntimeDeps {
  return { ...DEFAULT_DEPS, ...overrides };
}

/** 该用户的内核：工具与设置页的「打开浏览器」取的是同一个。浏览器不可用时给出原因。 */
export async function kernelFor(
  runtime: ProcessContext,
  userId: string,
  deps: BrowserRuntimeDeps,
): Promise<KernelAccess> {
  const status = await browserStatusOf(runtime, userId, deps.detector);
  if (!status.available) {
    return { unavailable: status.reason };
  }
  const dataDir = dataDirOf(runtime, userId);
  const kernel = await deps.kernels.acquire(userId, status.executable, () =>
    deps.createKernel({
      executable: status.executable,
      profileDir: path.join(dataDir, 'profile'),
      dataDir,
      gate: deps.sites.gate,
    }),
  );
  return { kernel };
}

export function browserToolExtension(overrides: Partial<BrowserRuntimeDeps> = {}): ToolExtension {
  const deps = runtimeDepsOf(overrides);
  // 提问通道取自本次装配的配置（主运行与会话工具访问都这样给）；没有时接管降级为「无法显示」。
  return ({ run, config }) => {
    const { sessionId, workspace } = run.session;
    const { userId } = workspace;
    // 按设置文件刷新一次网站访问审批；刷新完成之前照旧逐站询问。
    void deps.policies.refresh(
      userId,
      async () => (await browserSettingsOf(workspace.process, userId).read()).sitePolicy,
    );
    return [
      createBrowserTool({
        sessionId,
        sites: deps.sites,
        sensitive: deps.sensitive,
        kernel: () => kernelFor(workspace.process, workspace.userId, deps),
        ask: config.ask,
        brake: deps.brake,
        handoffDeadline: deps.handoffDeadline,
        pageReadsUnapproved: () => deps.policies.of(userId) === 'interactions',
        pause: deps.pause,
      }),
    ];
  };
}
