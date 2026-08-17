/**
 * 参数解析（tasks 5.1 / 5.6，design D2）。
 *
 * 解析是纯函数，因此"这串参数意味着什么"可以被完整地钉死，不必起进程。
 * 重点在**参数错误必须是参数错误**：一个被悄悄当成默认值的错拼，
 * 会让一次运行跑到别的会话、别的工作区，甚至跑一个和用户以为的不一样的任务。
 */
import { describe, expect, it } from 'vitest';

import { parseArgs } from '@/commands/args.js';

describe('顶层命令', () => {
  /**
   * 裸 `topos` 曾经打用法，而那个形状是被一条早期用例反推出来的，不是产品意图。
   * 一个持续会话形态的工具，最常敲的那一下必须直接进会话；用法归 `--help`。
   *
   * 断言写成**整体相等于不带任务的 run**，而不是只看 `kind`：分岔点只有一处
   * （见 `run.ts`），而它读的是 `prompt`、`interactive`、`json` 这几项——
   * 只比 `kind` 的话，裸命令悄悄带上了 `--json` 也测不出来。
   */
  it('裸 topos 就是不带任务的 run：持续会话是最常敲的那一下', () => {
    expect(parseArgs([])).toEqual(parseArgs(['run']));
    expect(parseArgs([])).toMatchObject({ kind: 'run', prompt: undefined, json: false });
  });

  it('--help 与 -h 才是用法', () => {
    expect([parseArgs(['--help']).kind, parseArgs(['-h']).kind]).toEqual(['help', 'help']);
  });

  it('--version 与 -v 等价', () => {
    expect([parseArgs(['--version']).kind, parseArgs(['-v']).kind]).toEqual(['version', 'version']);
  });

  it('未知命令是参数错误，且错误里点名了它', () => {
    const parsed = parseArgs(['nope']);

    expect(parsed.kind).toBe('usage-error');
    expect(parsed.kind === 'usage-error' && parsed.message).toContain('nope');
  });
});

describe('run', () => {
  it('位置参数即任务本身', () => {
    expect(parseArgs(['run', '把测试跑一遍'])).toMatchObject({
      kind: 'run',
      prompt: '把测试跑一遍',
    });
  });

  it('第二个位置参数是错误，不是"接着拼"——引号写漏时必须报错', () => {
    expect(parseArgs(['run', '把测试', '跑一遍']).kind).toBe('usage-error');
  });

  it('--json 蕴含非交互（由 run 命令落实），解析层如实记下它', () => {
    expect(parseArgs(['run', '任务', '--json'])).toMatchObject({ json: true });
  });

  it('--no-interactive 与 --interactive 各自落到布尔上，不给则由终端决定', () => {
    expect(parseArgs(['run', 'x', '--no-interactive'])).toMatchObject({ interactive: false });
    expect(parseArgs(['run', 'x', '--interactive'])).toMatchObject({ interactive: true });
    expect(parseArgs(['run', 'x'])).toMatchObject({ interactive: undefined });
  });

  it('--max-turns 只收正整数', () => {
    expect(parseArgs(['run', 'x', '--max-turns', '5'])).toMatchObject({ maxTurns: 5 });
    expect(parseArgs(['run', 'x', '--max-turns', '0']).kind).toBe('usage-error');
    expect(parseArgs(['run', 'x', '--max-turns', 'many']).kind).toBe('usage-error');
  });

  it('缺值的开关是参数错误，不是"当成空串"', () => {
    expect(parseArgs(['run', 'x', '--session']).kind).toBe('usage-error');
    expect(parseArgs(['run', 'x', '--session', '--json']).kind).toBe('usage-error');
  });

  it('-p 与位置参数二选一', () => {
    expect(parseArgs(['run', '-p', 'task.md'])).toMatchObject({ promptFile: 'task.md' });
    expect(parseArgs(['run', '任务', '-p', 'task.md']).kind).toBe('usage-error');
  });

  it('--transport 只认已实现的两种', () => {
    expect(parseArgs(['run', 'x', '--transport', 'stdio'])).toMatchObject({ transport: 'stdio' });
    expect(parseArgs(['run', 'x', '--transport', 'carrier-pigeon']).kind).toBe('usage-error');
  });

  it('未知开关是参数错误', () => {
    expect(parseArgs(['run', 'x', '--turbo']).kind).toBe('usage-error');
  });
});

describe('report', () => {
  it('需要一个运行标识', () => {
    expect(parseArgs(['report', 'run-1'])).toEqual({
      kind: 'report',
      runId: 'run-1',
      out: undefined,
      includeFiles: false,
    });
    expect(parseArgs(['report']).kind).toBe('usage-error');
    expect(parseArgs(['report', '--include-files']).kind).toBe('usage-error');
  });

  it('**默认不含文件正文**：只有显式 --include-files 才打开', () => {
    expect(parseArgs(['report', 'run-1'])).toMatchObject({ includeFiles: false });
    expect(parseArgs(['report', 'run-1', '--include-files'])).toMatchObject({ includeFiles: true });
  });

  it('--out 缺值是参数错误，不是"当成空串"', () => {
    expect(parseArgs(['report', 'run-1', '--out', 'site.json'])).toMatchObject({
      out: 'site.json',
    });
    expect(parseArgs(['report', 'run-1', '--out']).kind).toBe('usage-error');
  });

  it('未知开关是参数错误', () => {
    expect(parseArgs(['report', 'run-1', '--zip']).kind).toBe('usage-error');
  });
});

describe('replay / doctor / ws', () => {
  it('replay 需要会话标识', () => {
    expect(parseArgs(['replay', 's1'])).toEqual({ kind: 'replay', sessionId: 's1' });
    expect(parseArgs(['replay']).kind).toBe('usage-error');
  });

  it('doctor 不收参数', () => {
    expect(parseArgs(['doctor'])).toEqual({ kind: 'doctor' });
  });

  it('ws 三个子命令各自成形', () => {
    expect(parseArgs(['ws', 'list'])).toEqual({ kind: 'ws', action: 'list' });
    expect(parseArgs(['ws', 'new', 'w1'])).toEqual({
      kind: 'ws',
      action: 'new',
      workspaceId: 'w1',
    });
    expect(parseArgs(['ws', 'use', 'w1'])).toEqual({
      kind: 'ws',
      action: 'use',
      workspaceId: 'w1',
    });
  });

  it('ws use / new 缺标识是参数错误——否则会存下一个空的默认值', () => {
    expect(parseArgs(['ws', 'use']).kind).toBe('usage-error');
    expect(parseArgs(['ws', 'nope']).kind).toBe('usage-error');
  });
});

/**
 * 专家与流程：**两者的子命令面必须一模一样**。
 *
 * 各写一份解析的话，迟早出现「`expert show` 少给名字是参数错误，而 `workflow show`
 * 列出了全部」这种只在一条路径上成立的行为，因此这里两条命令逐项对照着钉。
 */
describe('expert / workflow', () => {
  it('list 与 show 各自成形，两组命令同形', () => {
    expect(parseArgs(['expert', 'list'])).toEqual({ kind: 'expert', action: 'list' });
    expect(parseArgs(['workflow', 'list'])).toEqual({ kind: 'workflow', action: 'list' });
    expect(parseArgs(['expert', 'show', 'researcher'])).toEqual({
      kind: 'expert',
      action: 'show',
      name: 'researcher',
    });
    expect(parseArgs(['workflow', 'show', 'review'])).toEqual({
      kind: 'workflow',
      action: 'show',
      name: 'review',
    });
  });

  it('show 缺名字是参数错误——不退化成列出全部', () => {
    expect(parseArgs(['expert', 'show']).kind).toBe('usage-error');
    expect(parseArgs(['workflow', 'show']).kind).toBe('usage-error');
  });

  it('认不出的子命令是参数错误，不静默退化成 list', () => {
    // `add` / `remove` 本次刻意不做：专家与流程是用户自己写的文件，没有"市场"这一说。
    expect(parseArgs(['expert', 'add', './x']).kind).toBe('usage-error');
    expect(parseArgs(['workflow', 'remove', 'x']).kind).toBe('usage-error');
    expect(parseArgs(['expert']).kind).toBe('usage-error');
  });

  it('list 后面多给一个参数是错误，不是悄悄忽略', () => {
    expect(parseArgs(['expert', 'list', '多余的']).kind).toBe('usage-error');
  });
});

/**
 * 产物命令面的参数（tasks 9.1 / 9.2）。
 *
 * 解析仍然是纯函数：**"这串参数意味着什么"在碰任何磁盘之前就落定**，
 * 于是拼错的子命令一律是码 2，而不是跑到一半才发现。
 */
describe('artifact / library', () => {
  it('artifact list 缺省不带任何筛选，也不展开历史版本', () => {
    expect(parseArgs(['artifact', 'list'])).toEqual({
      kind: 'artifact',
      action: 'list',
      filter: { runId: undefined, artifactKind: undefined, label: undefined, history: false },
    });
  });

  it('list 的四个筛选各自解析，互不干扰', () => {
    expect(
      parseArgs([
        'artifact',
        'list',
        '--run',
        'r1',
        '--kind',
        'document',
        '--label',
        '交付',
        '--history',
      ]),
    ).toEqual({
      kind: 'artifact',
      action: 'list',
      filter: { runId: 'r1', artifactKind: 'document', label: '交付', history: true },
    });
  });

  it('show 与 get 都要一个标识，get 另收一个落点', () => {
    expect(parseArgs(['artifact', 'show', 'a1'])).toEqual({
      kind: 'artifact',
      action: 'show',
      id: 'a1',
    });
    expect(parseArgs(['artifact', 'get', 'a1', '-o', 'dist'])).toEqual({
      kind: 'artifact',
      action: 'get',
      id: 'a1',
      out: 'dist',
    });
  });

  it('缺标识是参数错误——不给一个"默认取哪一件"的猜测', () => {
    expect(parseArgs(['artifact', 'get'])).toMatchObject({ kind: 'usage-error' });
    expect(parseArgs(['artifact', 'show'])).toMatchObject({ kind: 'usage-error' });
  });

  it('认不出的子命令是参数错误，不静默退化成 list', () => {
    expect(parseArgs(['artifact', 'delete', 'a1'])).toMatchObject({ kind: 'usage-error' });
  });

  it('library 缺省浏览全部，--search 收窄', () => {
    expect(parseArgs(['library'])).toEqual({ kind: 'library', search: undefined, all: false });
    expect(parseArgs(['library', '--search', '季度'])).toEqual({
      kind: 'library',
      search: '季度',
      all: false,
    });
  });

  it('library --all 跨所有工作空间——缺省只看当前那个', () => {
    expect(parseArgs(['library', '--all'])).toEqual({
      kind: 'library',
      search: undefined,
      all: true,
    });
    // 两个开关能一起用：跨空间地搜。
    expect(parseArgs(['library', '--all', '--search', '季度'])).toEqual({
      kind: 'library',
      search: '季度',
      all: true,
    });
  });

  it('--search 后面没跟值是参数错误，而不是搜一个空串', () => {
    expect(parseArgs(['library', '--search'])).toMatchObject({ kind: 'usage-error' });
  });
});
