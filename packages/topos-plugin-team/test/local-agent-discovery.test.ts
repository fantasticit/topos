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
