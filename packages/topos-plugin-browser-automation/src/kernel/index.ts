/** 内核对工具层的公开面。接口说明见本 change 的 `research/kernel-interface.md`。 */
import { createBrowserKernel } from './kernel.js';
import { launchBrowser } from './playwright-driver.js';
import { wipeProfile } from './profile-wipe.js';
import type { BrowserKernel, OriginGate } from './types.js';

export { BROWSER_ERROR_CODES, BrowserKernelError, type BrowserErrorCode } from './errors.js';
export { createBrowserKernel } from './kernel.js';
export { httpOriginOf } from './origin.js';
export { classifySensitiveField, isPrintableKey, type SensitiveKind } from './sensitive.js';
export type { FieldFacts } from './driver.js';
export type * from './types.js';

export interface LocalKernelInput {
  /** 浏览器程序的绝对路径。 */
  readonly executable: string;
  /** 资料目录，须在插件自己的数据目录之下。 */
  readonly profileDir: string;
  /** 插件自己的数据目录。清除浏览数据前据此核对资料目录确实在它之下。 */
  readonly dataDir: string;
  readonly gate?: OriginGate;
}

/** 驱动本机浏览器的内核。创建时不启动浏览器。 */
export function createLocalBrowserKernel(input: LocalKernelInput): BrowserKernel {
  return createBrowserKernel({
    launch: () => launchBrowser({ executable: input.executable, profileDir: input.profileDir }),
    wipeProfile: () => wipeProfile({ profileDir: input.profileDir, dataDir: input.dataDir }),
    ...(input.gate === undefined ? {} : { gate: input.gate }),
  });
}
