import { describe, expect, it } from 'vitest';

import { parseExternalAgentCommand } from '@/node/cli-arguments.js';

const errorOf = (argv: readonly string[]): boolean => 'error' in parseExternalAgentCommand(argv);

describe('外部 Agent 插件命令参数', () => {
  it('解析档案维护命令并应用明确的缺省值', () => {
    expect(parseExternalAgentCommand(['list'])).toEqual({ input: { action: 'list' } });
    expect(parseExternalAgentCommand(['tasks'])).toEqual({ input: { action: 'tasks' } });
    expect(parseExternalAgentCommand(['upsert', 'codex-1', '--provider', 'codex'])).toEqual({
      input: {
        action: 'upsert',
        profile: {
          id: 'codex-1',
          provider: 'codex',
          name: 'codex-1',
          command: 'codex',
          enabled: true,
        },
      },
    });
    expect(parseExternalAgentCommand(['remove', 'codex-1'])).toEqual({
      input: { action: 'remove', id: 'codex-1' },
    });
  });

  it('保留审阅、合入和不确定交付所需的完整凭据', () => {
    expect(
      parseExternalAgentCommand([
        'merge',
        'task-1',
        '--session',
        'session-1',
        '--fingerprint',
        'review-1',
        '--target-branch',
        'main',
      ]),
    ).toEqual({
      input: {
        action: 'merge',
        id: 'task-1',
        sessionId: 'session-1',
        fingerprint: 'review-1',
        targetBranch: 'main',
      },
    });
    expect(
      parseExternalAgentCommand([
        'resume-pending',
        'task-1',
        '--session',
        'session-1',
        '--instruction',
        'turn-1',
      ]),
    ).toEqual({
      input: {
        action: 'resume-pending',
        id: 'task-1',
        sessionId: 'session-1',
        instructionId: 'turn-1',
      },
    });
  });

  it('拒绝未知提供方、缺失凭据、重复旗标和游离参数', () => {
    expect(errorOf(['upsert', 'agent', '--provider', 'unknown'])).toBe(true);
    expect(errorOf(['merge', 'task', '--session', 'session'])).toBe(true);
    expect(errorOf(['inspect', 'task', '--session', 'one', '--session', 'two'])).toBe(true);
    expect(errorOf(['list', 'extra'])).toBe(true);
  });

  it('显式档案字段覆盖缺省值，空模型不写入档案', () => {
    expect(
      parseExternalAgentCommand([
        'upsert',
        'agent-1',
        '--provider',
        'gemini',
        '--name',
        '审阅执行器',
        '--command',
        '/opt/bin/gemini',
        '--enabled',
        'false',
        '--model',
        '',
      ]),
    ).toEqual({
      input: {
        action: 'upsert',
        profile: {
          id: 'agent-1',
          provider: 'gemini',
          name: '审阅执行器',
          command: '/opt/bin/gemini',
          enabled: false,
        },
      },
    });
    expect(parseExternalAgentCommand(['upsert', 'ag', '--provider', 'antigravity'])).toMatchObject({
      input: { profile: { command: 'agy' } },
    });
  });

  it('目标分支和指纹只由对应审阅动作消费', () => {
    expect(
      parseExternalAgentCommand([
        'diff',
        'task',
        '--session',
        'session',
        '--target-branch',
        'main',
      ]),
    ).toEqual({
      input: {
        action: 'diff',
        id: 'task',
        sessionId: 'session',
        targetBranch: 'main',
      },
    });
    expect(errorOf(['diff', 'task', '--session', 'session', '--fingerprint', 'review'])).toBe(true);
    expect(errorOf(['inspect', 'task', '--session', 'session', '--target-branch', 'main'])).toBe(
      true,
    );
  });

  it('旗标必须成对且取值不能是下一个旗标', () => {
    expect(errorOf(['inspect', 'task', '--session'])).toBe(true);
    expect(errorOf(['inspect', 'task', 'session', 'owner'])).toBe(true);
    expect(errorOf(['inspect', 'task', '--session', '--target-branch', 'main'])).toBe(true);
  });

  it('将帮助识别为插件自己的命令行为', () => {
    expect(parseExternalAgentCommand(['--help'])).toEqual({ input: { action: 'help' } });
    expect(parseExternalAgentCommand(['help'])).toEqual({ input: { action: 'help' } });
  });
});
