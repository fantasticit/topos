/**
 * **本机命令行那几家在界面上叫什么、配哪个图标。**
 *
 * 一张表而不是两条 `if` 链，理由是它有**两个消费者**（团队看板与文件面板），而两处各写
 * 一遍的下场是其中一处漏掉新加的那一家——第三家（Gemini CLI）进来之前，那两处的兜底
 * 分别写着 `本机 · ${provider}`，于是它会以命令名 `gemini` 的样子出现在卡片上，
 * 而旁边两位是产品名。
 *
 * **不认识的一律照原样报出来**：协议那一格是开放的字符串
 * （`MemberExecutionRuntime` 的 `provider: string`），一个比界面新的宿主可以派出这里
 * 还不认识的一家。报它自己的名字比报「未知」有用——用户至少认得出那是什么。
 */
import type { MemberExecutionRuntime } from '@topos/core/protocol';
import type { AgentProductProvider } from '@topos/ui/shared/ui/AgentProductIcon.js';

const LOCAL_AGENT_LABELS: Readonly<Record<string, string>> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  gemini: 'Gemini CLI',
};

/** 有品牌图标的那几家。**判据与标签表分开**：将来可能先支持一家、再补它的图标。 */
const ICON_PROVIDERS: readonly AgentProductProvider[] = ['claude-code', 'codex', 'gemini'];

export function localAgentLabelOf(provider: string): string {
  return LOCAL_AGENT_LABELS[provider] ?? provider;
}

/** 这一位有品牌图标吗；没有（或不是本机命令行）就交 `undefined`，由调用点决定兜底。 */
export function productProviderOf(
  execution: MemberExecutionRuntime | undefined,
): AgentProductProvider | undefined {
  if (execution?.kind !== 'local-cli') {
    return undefined;
  }
  const provider = execution.provider as AgentProductProvider;
  return ICON_PROVIDERS.includes(provider) ? provider : undefined;
}
