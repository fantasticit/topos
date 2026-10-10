/**
 * 「这一位跑在什么上」的人话（成员卡、`@` 候选说明与活动分区共用一份）。浏览器安全。
 *
 * **不认识的本机运行时照原样报出来**：协议那一格是开放字符串，一个比本插件新的宿主可以派出这里
 * 还不认识的一家。报它自己的名字比报「未知」有用——用户至少认得出那是什么。
 */
import { BRAND_NAME } from './brand.js';
import type { MemberExecutionRuntime } from './protocol/member-frames.js';

const LOCAL_AGENT_LABELS: Readonly<Record<string, string>> = {
  claude: 'Claude Code',
  codex: 'Codex',
  gemini: 'Gemini CLI',
  antigravity: 'Antigravity CLI',
};

export function localAgentLabelOf(provider: string): string {
  return LOCAL_AGENT_LABELS[provider] ?? provider;
}

/** 选人时的运行方式（`@` 候选、名册）：没有配置即按内置说。 */
export function configuredRuntimeLabelOf(execution: MemberExecutionRuntime | undefined): string {
  if (execution?.kind === 'local-cli') {
    return `本机 · ${localAgentLabelOf(execution.provider)}`;
  }
  return execution?.kind === 'a2a' ? '远程服务' : `${BRAND_NAME}内置`;
}
