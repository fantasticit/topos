/**
 * 设置页与输入框恢复行共用的引擎动作（切片 B）。每个动作只做一件事，结论交回调用方落到界面：
 *
 * - 重新检测：按现有授权再查一次，**不弹授权**（两处同名同义）。
 * - 使用本机账号 / 重新授权本机程序：一次申请检查与登录两份请求，确认后再查。
 * - 登录：先确保两份请求已授权（都已授权时平台不弹窗），再请后台代跑登录。
 * - 撤销授权：撤掉两份请求，再查一次（结论回到「需要程序授权」）。
 */
import type { Availability, EngineProgram, LocalEnginesPort, LoginProgress } from './types.js';

/** 授权预览失败时能说出的结论：找不到程序是未安装，其余只能说检查失败。 */
export function previewFailure(error: unknown): Availability {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'PROCESS_EXECUTABLE_NOT_FOUND'
    ? { state: 'not-installed', cause: 'program-missing', checkedAt: Date.now() }
    : { state: 'check-failed', cause: 'unknown', checkedAt: Date.now() };
}

export async function recheckEngine(port: LocalEnginesPort, id: string): Promise<Availability> {
  try {
    const result = await port.check(id);
    return { ...result, checkedAt: result.checkedAt ?? Date.now() };
  } catch {
    return { state: 'check-failed', cause: 'unknown', checkedAt: Date.now() };
  }
}

/**
 * 「使用本机账号」的授权这一步（一次弹窗，几款都在里面）：`granted` 之后由调用方去检测；用户在
 * 弹窗里取消是 `declined`，什么也不变；授权预览失败时交回能说出的那条结论（{@link previewFailure}）。
 */
export async function grantLocalAccounts(
  port: LocalEnginesPort,
  profiles: readonly EngineProgram[],
): Promise<'granted' | 'declined' | Availability> {
  if (port.authorize === undefined) {
    return 'granted';
  }
  try {
    return (await port.authorize(profiles)) ? 'granted' : 'declined';
  } catch (error) {
    return previewFailure(error);
  }
}

/** 开始登录；用户在授权弹窗里取消交回 `undefined`。平台拒绝或启动失败原样抛出。 */
export async function startLogin(
  port: LocalEnginesPort,
  profile: EngineProgram,
): Promise<LoginProgress | undefined> {
  if (port.authorize !== undefined && !(await port.authorize([profile]))) {
    return undefined;
  }
  return port.login(profile.id, 'start');
}

export async function revokeEngine(
  port: LocalEnginesPort,
  profile: EngineProgram,
): Promise<Availability> {
  await port.revoke?.(profile);
  return recheckEngine(port, profile.id);
}
