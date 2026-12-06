/**
 * 网站访问审批（U33）的取值。后端与设置页共用这一份；这里不引入任何只能在宿主进程里跑的模块。
 *
 * `interactions` 只在操作网页（点击、输入、上传等）时按网站询问，打开与读取不问；`every-site`
 * 访问每个新网站都询问（此前的行为）。没存过时是前者（裁决 Q9）。
 */
export type SitePolicy = 'interactions' | 'every-site';

export const SITE_POLICIES: readonly SitePolicy[] = ['interactions', 'every-site'];

export const DEFAULT_SITE_POLICY: SitePolicy = 'interactions';

export function isSitePolicy(value: unknown): value is SitePolicy {
  return SITE_POLICIES.includes(value as SitePolicy);
}
