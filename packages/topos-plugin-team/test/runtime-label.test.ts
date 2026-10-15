/**
 * **本机命令行那几家在界面上的名字**（自 App `local-agent-label.test.ts` 迁入：这张表随成员卡、`@`
 * 候选说明与活动分区一起住进本插件，硬切 C6）。第三家进来时，兜底不许把它显示成命令名，而旁边两位
 * 是产品名。
 */
import { describe, expect, it } from 'vitest';

import { configuredRuntimeLabelOf, localAgentLabelOf } from '@/runtime-label.js';

describe('本机 Agent 的界面名字', () => {
  it.each([
    ['claude', 'Claude Code'],
    ['codex', 'Codex'],
    ['gemini', 'Gemini CLI'],
    ['antigravity', 'Antigravity CLI'],
  ])('%s 报的是产品名，不是命令名', (provider, expected) => {
    expect(localAgentLabelOf(provider)).toBe(expected);
  });

  /* 协议那一格是开放字符串：报它自己的名字比报「未知」有用。 */
  it('不认识的那些照原样报出来', () => {
    expect(localAgentLabelOf('copilot')).toBe('copilot');
  });

  it('选人时的运行方式：本机带产品名，远程与内置各是一档，三档互不相同', () => {
    const local = configuredRuntimeLabelOf({ kind: 'local-cli', provider: 'codex' });
    const remote = configuredRuntimeLabelOf({ kind: 'a2a' });
    const builtin = configuredRuntimeLabelOf(undefined);

    expect(local).toContain(localAgentLabelOf('codex'));
    expect(new Set([local, remote, builtin]).size).toBe(3);
    expect(configuredRuntimeLabelOf({ kind: 'topos' })).toBe(builtin);
  });
});
