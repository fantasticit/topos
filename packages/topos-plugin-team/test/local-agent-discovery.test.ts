import type { ProcessRunner } from '@topos/core';
import { describe, expect, it } from 'vitest';

import { discoverLocalAgents } from '@/node/local-agent-discovery.js';

describe('发现本机 Agent', () => {
  it('只运行版本探测并过滤不存在的命令', async () => {
    const calls: string[][] = [];
    const runner: ProcessRunner = {
      run: async ({ argv }) => {
        calls.push([...argv]);
        return argv[0] === 'claude'
          ? {
              exitCode: 0,
              stdout: '2.1.263 (Claude Code)\n',
              stderr: '',
              timedOut: false,
              outputTruncated: false,
            }
          : {
              exitCode: null,
              stdout: '',
              stderr: '',
              timedOut: false,
              outputTruncated: false,
              spawnError: 'ENOENT',
            };
      },
    };

    expect(await discoverLocalAgents({ runner, cwd: '/workspace', env: { PATH: '/bin' } })).toEqual(
      [
        {
          provider: 'claude-code',
          command: 'claude',
          displayName: 'Claude Code',
          version: '2.1.263 (Claude Code)',
        },
      ],
    );
    expect(calls.slice(0, 2)).toEqual([
      ['claude', '--version'],
      ['codex', '--version'],
    ]);
    expect(calls.every((argv) => argv.length === 2 && argv[1] === '--version')).toBe(true);
  });
});

/**
 * **第三家。**
 *
 * 加一家本机命令行此前要在宿主里再写一份 argv 与一份流式读者；那两份现在都归
 * `@topos/plugin-external-agent` 管，因此这里真正要守的只有"找不找得到它"。
 */
describe('Gemini CLI 也在候选里', () => {
  it('装了就发现得到，报的是产品名不是命令名', async () => {
    const runner: ProcessRunner = {
      run: async ({ argv }) =>
        argv[0] === 'gemini'
          ? {
              exitCode: 0,
              stdout: '0.59.0\n',
              stderr: '',
              timedOut: false,
              outputTruncated: false,
            }
          : {
              exitCode: null,
              stdout: '',
              stderr: '',
              timedOut: false,
              outputTruncated: false,
              spawnError: 'ENOENT',
            },
    };

    expect(await discoverLocalAgents({ runner, cwd: '/workspace', env: { PATH: '/bin' } })).toEqual(
      [{ provider: 'gemini', command: 'gemini', displayName: 'Gemini CLI', version: '0.59.0' }],
    );
  });
});
