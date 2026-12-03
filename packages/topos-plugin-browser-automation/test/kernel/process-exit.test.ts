import { describe, expect, it } from 'vitest';
import { parseProfileProcesses, waitForProfileExit } from '@/kernel/process-exit.js';

describe('按资料目录匹配浏览器进程', () => {
  it('只认 --user-data-dir 恰好等于该目录的进程，前缀相同的别的目录不算', () => {
    const output = [
      '  101 /Apps/Chrome --user-data-dir=/data/profile --remote-debugging-pipe',
      '  102 /Apps/Chrome Helper --type=renderer --user-data-dir=/data/profile',
      '  103 /Apps/Chrome --user-data-dir=/data/profile-2 --flag',
      '  104 /Apps/Chrome --user-data-dir=/elsewhere',
      '  105 grep something',
    ].join('\n');
    expect(parseProfileProcesses(output, '/data/profile')).toEqual([101, 102]);
  });
});

describe('等浏览器进程真正退出', () => {
  it('轮询到进程数为零才返回，宽限期内不强杀', async () => {
    const remaining = [[1, 2], [2], []];
    const killed: number[] = [];
    let polls = 0;
    const outcome = await waitForProfileExit({
      profileDir: '/data/profile',
      platform: 'darwin',
      pollMs: 1,
      graceMs: 10_000,
      list: async () => remaining[Math.min(polls++, remaining.length - 1)] ?? [],
      kill: (pid) => killed.push(pid),
    });
    expect(outcome).toBe('exited');
    expect(polls).toBe(3);
    expect(killed).toEqual([]);
  });

  it('超过宽限期仍在的进程才强杀，并且只杀匹配到的那些', async () => {
    const killed: number[] = [];
    const outcome = await waitForProfileExit({
      profileDir: '/data/profile',
      platform: 'linux',
      pollMs: 1,
      graceMs: 5,
      list: async () => (killed.length > 0 ? [] : [7, 8]),
      kill: (pid) => killed.push(pid),
    });
    expect(outcome).toBe('killed');
    expect(killed).toEqual([7, 8]);
  });

  it('Windows 上不匹配进程也不强杀，如实答未核实', async () => {
    let listed = 0;
    const outcome = await waitForProfileExit({
      profileDir: 'C:\\data\\profile',
      platform: 'win32',
      list: async () => {
        listed += 1;
        return [1];
      },
      kill: () => {
        throw new Error('must not kill');
      },
    });
    expect(outcome).toBe('unverified');
    expect(listed).toBe(0);
  });
});
