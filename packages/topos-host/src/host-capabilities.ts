/**
 * 桌面宿主的**可选能力开关**：哪些工具面这次装、哪些不装。
 *
 * 从 `host.ts` 分出来是因为那份文件已到有效行上限，而这一块本来就自成一件事——
 * 它只认环境变量，不认宿主实例。
 */
/**
 * 可选能力的开关：**缺省全开**，显式关掉才关。
 *
 * 键名与命令行那边**刻意同名**：同一台机器上两个宿主对同一句话的理解必须一致，
 * 否则用户会遇到"命令行里关掉了，桌面上还开着"。两份常量各自定义而不共享，
 * 是因为它们分别是两个宿主自己的环境契约（`@topos/core` 不读环境变量）。
 */
export const HOST_ENV_KEYS = {
  work: 'TOPOS_WORK',
  subagent: 'TOPOS_SUBAGENT',
  workflow: 'TOPOS_WORKFLOW',
  team: 'TOPOS_TEAM',
  skillInstall: 'TOPOS_SKILL_INSTALL',
} as const;

/** 关得掉：`0` / `false` / `off` / 空串都算关。其余（含没设）算开。 */
export function capabilityEnabled(
  env: Readonly<Record<string, string | undefined>>,
  key: string,
): boolean {
  const raw = env[key];
  if (raw === undefined) {
    return true;
  }
  const normalized = raw.trim().toLowerCase();
  return normalized !== '0' && normalized !== 'false' && normalized !== 'off' && normalized !== '';
}
