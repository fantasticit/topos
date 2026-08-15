/**
 * 引导文件里**只取数据根那一项**。
 *
 * 桌面端刻意不读它的 `user` 字段：那是命令行向导写的，跟着它走等于让另一个
 * 宿主的配置决定本客户端以谁的身份打开。数据根则相反——同一台机器一份数据，
 * 两边共用没有争议。
 */
import { readBootstrap, type BootstrapDeps } from '@topos/core';

export type { BootstrapDeps };

export function readBootstrapHomeOnly(deps?: BootstrapDeps): string | undefined {
  return readBootstrap(deps).home;
}
