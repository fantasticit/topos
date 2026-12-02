import type { PluginSessionIdentity, PluginSessionPresentation } from '@topos/plugin-contract';

/**
 * 会话头只有一个身份。**执行者在场时以执行者为准**，人设身份连同它在平台上的附属行为
 * （设置入口、隐藏任务工具、检查器档、输入框占位语、回合头像）一并让位，回到普通会话的样子。
 *
 * 判据只此一处：工作栏、检查器与会话身份上下文都从这里取，分开判会漏掉其中一项。
 */
export function personaIdentityOf(
  presentation: Pick<PluginSessionPresentation, 'identity' | 'executor'> | undefined,
): PluginSessionIdentity | undefined {
  return presentation?.executor === undefined ? presentation?.identity : undefined;
}
