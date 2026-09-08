import { describe, expect, it } from 'vitest';

import { parseAgentProfile, serializeAgentProfile } from '@/agent-profile.js';

describe('Agent 档案', () => {
  it('往返保留角色说明与本机运行方式', () => {
    const profile = parseAgentProfile(
      JSON.stringify({
        id: 'claude-developer',
        displayName: 'Claude 开发',
        description: '负责实现与测试',
        instructions: '先运行测试，再修改实现。',
        expert: 'developer',
        tools: ['Read', 'Bash'],
        runtime: {
          kind: 'local-cli',
          provider: 'claude-code',
          command: '/opt/bin/claude',
          version: '2.1.0',
        },
      }),
      'claude-developer',
    );

    expect(parseAgentProfile(serializeAgentProfile(profile), profile.id)).toEqual(profile);
  });

  it('远程凭据只接受环境变量引用', () => {
    expect(() =>
      parseAgentProfile(
        JSON.stringify({
          id: 'remote-reviewer',
          displayName: '远程评审',
          description: '检查改动',
          instructions: '报告阻断问题。',
          expert: 'reviewer',
          tools: [],
          runtime: {
            kind: 'a2a',
            agentCardUrl: 'https://127.0.0.1/.well-known/agent-card.json',
            token: 'secret',
          },
        }),
        'remote-reviewer',
      ),
    ).toThrow(/环境变量/);
  });
});
