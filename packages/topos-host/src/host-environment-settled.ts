/**
 * **宿主环境表里用户 shell 的 `PATH` 回填何时收场（含失败）。**
 *
 * 回填在后台服务就绪之后才起（`user-shell-path.ts`），而宿主早在那之前就建好了。按命令名
 * 查找本机程序的地方先等这一刻，免得冷启动时拿最小 `PATH` 误报「未找到程序」，或选到与用户
 * shell 不同的那一份。没有登记即视为已就绪：命令行宿主与用例的环境表从一开始就是全的。
 */
import type { ToposHost } from './host.js';

const settled = new WeakMap<ToposHost, Promise<void>>();

export function setHostEnvironmentSettled(host: ToposHost, settling: Promise<void>): void {
  settled.set(host, settling);
}

export function hostEnvironmentSettled(host: ToposHost): Promise<void> {
  return settled.get(host) ?? Promise.resolve();
}
