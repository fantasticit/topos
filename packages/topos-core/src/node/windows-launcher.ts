/**
 * Windows 原生受限令牌启动器的路径**由部署方显式给出**。
 *
 * 为什么不去 `PATH` 里找一个叫 `topos-confine.exe` 的东西：那等于把沙箱的信任根
 * 交给任何能改 `PATH` 的人。为什么不写死一个安装目录：库替部署方选定信任根，
 * 与「缺省本身就是一个策略决定」是同一类错误。
 *
 * 没配 = 没有原生扩展 = 该后端在本主机不可用 → `confine` 抛 `SANDBOX_UNAVAILABLE`
 * （design D9 / tasks 6.3）。想在这种主机上跑，只能由部署方显式把模式解析成
 * `danger-full-access`，从而根本不走沙箱接缝——不存在「悄悄放行」这条路。
 */
// 名字本身住在协议层（`protocol/paths.ts`）：它是要告诉用户的东西，界面也引得到。
import { WINDOWS_CONFINE_ENV } from '../protocol/paths.js';

export { WINDOWS_CONFINE_ENV };

/** 读取部署方配置的启动器绝对路径；未配置或只有空白一律视为未配置。 */
export function resolveWindowsConfineLauncher(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | undefined {
  const configured = env[WINDOWS_CONFINE_ENV]?.trim() ?? '';
  return configured === '' ? undefined : configured;
}
