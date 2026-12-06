/**
 * 各用户此刻生效的网站访问审批（U33），按用户记在进程内。
 *
 * 平台按工具的安全声明同步地问「这次调用是什么副作用」，而用户的选择存在设置文件里、读它是
 * 异步的，所以这里记一份：每次装配工具时按设置文件刷新一次，设置页读到或保存后当场更新。
 *
 * **没记到就按「访问每个新网站都询问」处理**（`of` 答 `undefined`，调用方据此照旧逐站询问）：
 * 读不到设置、设置损坏、刷新还没完成，都不能放宽审批。
 */
import type { SitePolicy } from '../site-policy.js';

export function createSitePolicies() {
  const known = new Map<string, SitePolicy>();
  return {
    of(userId: string): SitePolicy | undefined {
      return known.get(userId);
    },
    set(userId: string, policy: SitePolicy): void {
      known.set(userId, policy);
    },
    /** 按 `read` 刷新；读不到时忘掉旧值，回到逐站询问。 */
    async refresh(userId: string, read: () => Promise<SitePolicy>): Promise<void> {
      try {
        known.set(userId, await read());
      } catch {
        known.delete(userId);
      }
    },
  };
}

export type SitePolicies = ReturnType<typeof createSitePolicies>;

/** 本插件进程内唯一的一份。 */
export const sitePolicies = createSitePolicies();
