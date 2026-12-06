/**
 * 固定的网站访问审批：不读设置文件，免得装配工具时的异步刷新与用例里的调用赛跑。
 * 不给值即「没记到」，与读不到设置时一样按逐站询问处理。
 */
import type { SitePolicies } from '@/authority/site-policies.js';
import type { SitePolicy } from '@/settings.js';

export function fixedSitePolicies(policy?: SitePolicy): SitePolicies {
  return {
    of: () => policy,
    set: () => undefined,
    refresh: async () => undefined,
  };
}
