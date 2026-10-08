/** 客户端在 `session.submit` 里写给外部 Agent 的执行目录附注（与 App 的数据边界同一形状）。 */
export const EXTERNAL_AGENT_PLUGIN_ID = '@topos/plugin-external-agent';

export function externalProjectNote(
  project: string,
): Readonly<Record<string, Readonly<Record<string, unknown>>>> {
  return { [EXTERNAL_AGENT_PLUGIN_ID]: { project } };
}
