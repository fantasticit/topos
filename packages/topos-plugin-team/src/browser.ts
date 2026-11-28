/** 本插件在召唤目录里的提供方标识（= 包名；与 `runtime.ts` 的 `TEAM_PLUGIN_ID` 同值）。 */
export const TEAM_SUMMON_PROVIDER = '@topos/plugin-team';

export const AGENT_COLLABORATION_SURFACE = {
  id: 'agent-collaboration',
  capabilityId: 'team',
  title: '角色配置',
  icon: 'users-round',
  layout: 'page',
} as const;

/*
 * 成员帧的线上契约（浏览器安全：只依赖 `@topos/core/protocol` 与 `@topos/plugin-contract`）。
 * 过渡期给 App 的成员卡读帧用；C6-6 改为 owner 键控描述符后随之收窄。
 */
export * from './protocol/member-frames.js';
