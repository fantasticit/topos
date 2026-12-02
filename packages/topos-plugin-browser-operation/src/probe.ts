/**
 * 「找到了」之后的第二级判断：这个程序能不能被本插件用私有管道驱动。
 *
 * 不用 `--version`：Windows 上 `chrome.exe --version` 不向标准输出打印（未在本仓验证，不作依据）。
 * 改为无界面起一次、临时配置目录、经现成的 `--remote-debugging-pipe` 发 CDP `Browser.getVersion`，
 * 拿到 product 立即关掉——这正好回答「有没有用」，各平台走同一条路。代价是一次真实启动，
 * 所以只在重新检测与保存时做，读设置页时不做。
 *
 * **Windows 未经真机验证**：管道启动在 Windows 上沿用打开浏览器的同一实现，但本次只在 macOS
 * 实测过。降级：检测失败答 `{ ok: false }`，界面报「浏览器无法启动」并给出填写其他路径的出路；
 * 打开浏览器本身不以检测结果为前提，用户仍可在任务里直接尝试。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchChromium } from './chromium-pipe.js';

export type ProbeResult = { readonly ok: true; readonly version?: string } | { readonly ok: false };

export type Probe = (executable: string) => Promise<ProbeResult>;

const EXIT_WAIT_MS = 5_000;

/** `HeadlessChrome/131.0.6778.86` → `131.0.6778.86`；认不出就不给版本，不编。 */
export function versionOfProduct(product: unknown): string | undefined {
  if (typeof product !== 'string') {
    return undefined;
  }
  return /\/(\d+(?:\.\d+)+)/u.exec(product)?.[1];
}

export const probeBrowser: Probe = async (executable) => {
  const profile = await mkdtemp(path.join(tmpdir(), 'topos-browser-probe-'));
  let pipe: Awaited<ReturnType<typeof launchChromium>> | undefined;
  try {
    pipe = await launchChromium(executable, profile, { headless: true });
    const info = (await pipe.command('Browser.getVersion')) as { product?: unknown } | undefined;
    const version = versionOfProduct(info?.product);
    return version === undefined ? { ok: true } : { ok: true, version };
  } catch {
    return { ok: false };
  } finally {
    if (pipe !== undefined) {
      pipe.close();
      // 等进程退出再删临时配置，否则它退出前还会写回文件；最多等几秒，不让检测卡住。
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        pipe.exited,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, EXIT_WAIT_MS);
        }),
      ]);
      clearTimeout(timer);
    }
    // 尽力清理：Windows 上目录可能仍被占用；留下的只是系统临时目录里的一份临时配置。
    await rm(profile, { recursive: true, force: true }).catch(() => undefined);
  }
};
