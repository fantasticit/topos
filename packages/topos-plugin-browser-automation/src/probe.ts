/**
 * 「找到了」之后的第二级判断：这个程序能不能被本插件驱动。
 *
 * 不用 `--version`：Windows 上 `chrome.exe --version` 不向标准输出打印（未在本仓验证，不作依据）。
 * 改为走内核同一条启动路径无界面起一次、用临时资料目录、问到产品串就关掉——这正好回答
 * 「有没有用」，各平台走同一条路。代价是一次真实启动，所以只在重新检测与保存时做，读设置页时不做。
 *
 * **Windows 未经真机验证**。降级：检测失败答 `{ ok: false }`，由界面给出填写其他路径的出路。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DriverBrowser } from './kernel/driver.js';
import { launchBrowser, type LaunchInput } from './kernel/playwright-driver.js';

export type ProbeResult = { readonly ok: true; readonly version?: string } | { readonly ok: false };

export type Probe = (executable: string) => Promise<ProbeResult>;

/** `HeadlessChrome/131.0.6778.86` → `131.0.6778.86`；认不出就不给版本，不编。 */
export function versionOfProduct(product: unknown): string | undefined {
  if (typeof product !== 'string') {
    return undefined;
  }
  return /\/(\d+(?:\.\d+)+)/u.exec(product)?.[1];
}

export function createProbe(launch: (input: LaunchInput) => Promise<DriverBrowser>): Probe {
  return async (executable) => {
    const profileDir = await mkdtemp(path.join(tmpdir(), 'topos-browser-probe-'));
    let browser: DriverBrowser | undefined;
    try {
      browser = await launch({ executable, profileDir, headless: true });
      const version = versionOfProduct(await browser.product());
      return version === undefined ? { ok: true } : { ok: true, version };
    } catch {
      return { ok: false };
    } finally {
      // 先关浏览器并等它退出，再删临时资料目录，否则它退出前还会写回文件。
      await browser?.close().catch(() => undefined);
      // 尽力清理：Windows 上目录可能仍被占用；留下的只是系统临时目录里的一份临时资料。
      await rm(profileDir, { recursive: true, force: true }).catch(() => undefined);
    }
  };
}

export const probeBrowser: Probe = createProbe(launchBrowser);
