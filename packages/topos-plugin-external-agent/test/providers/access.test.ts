/**
 * **一次外部轮次在本机能做到什么份上。**
 *
 * 这一格是给「团队成员」那条路加的。两条路的默认恰好相反，而两者都对：
 *
 *  - **对话里被 @ 出来的外部 Agent**：用户刚刚亲手点了那次授权，档位一律最宽
 *    （`authorization.ts`）。不给 `access` 就是这一档，三家的参数一个字没动。
 *  - **团队里的一位成员**：派活的是团长（一个模型），不是人。它的边界由用户事先在
 *    成员档案里定死——只读的成员必须真的只读，而不是"反正跑在用户账号下"。
 *
 * 没有这一格时，把成员执行改成走本插件等于**把每一位只读成员静默提升成完全放行**，
 * 而屏幕上不会有任何一处说得出来。
 */
import { describe, expect, it } from 'vitest';

import { createClaudeAdapter } from '@/providers/claude.js';
import { createCodexAdapter } from '@/providers/codex.js';
import { createGeminiAdapter } from '@/providers/gemini.js';
import type { ExternalAccess, ProviderTurn } from '@/ports.js';
import { fakeProcess, output } from '@test/fake-process.js';

function claudeTurn(access?: ExternalAccess, effort?: string): ProviderTurn {
  return {
    profile: {
      id: 'claude',
      name: 'Claude Code',
      provider: 'claude',
      command: 'claude',
      enabled: true,
      ...(effort === undefined ? {} : { effort }),
    },
    cwd: process.cwd(),
    prompt: '干活',
    signal: new AbortController().signal,
    async emit() {},
    ...(access === undefined ? {} : { access }),
  };
}

async function claudeArgs(access?: ExternalAccess, effort?: string): Promise<readonly string[]> {
  const supervisor = fakeProcess((launch) => {
    output(launch, { type: 'result', subtype: 'success', is_error: false });
  });
  await createClaudeAdapter(supervisor, { PATH: 'p' }).run(claudeTurn(access, effort));
  return supervisor.launches[0]?.args ?? [];
}

describe('Claude Code 的授权档位', () => {
  it('不给档位时一字不变：外部 Agent 那条路是用户当场授权的', async () => {
    const args = await claudeArgs();

    expect(args).toContain('bypassPermissions');
    expect(args).not.toContain('--add-dir');
  });

  it('只读的成员真的只读，不是"反正跑在用户账号下"', async () => {
    const args = await claudeArgs({ level: 'read-only' });

    expect(args).toContain('dontAsk');
    expect(args).not.toContain('bypassPermissions');
  });

  it('可写的成员按可写档，仍然不是完全放行', async () => {
    const args = await claudeArgs({ level: 'workspace-write' });

    expect(args).toContain('acceptEdits');
    expect(args).not.toContain('bypassPermissions');
  });

  it('显式选了完全放行才给完全放行', async () => {
    const args = await claudeArgs({ level: 'full' });

    expect(args).toContain('bypassPermissions');
  });

  /*
   * **一份清单而不是一个目录**，这一条是实测逼出来的：一次任务同时要读一个代码仓与
   * 一份放在别处的输入文件，成员两个都够不着，四个工作项全部卡在第一步。
   */
  it('工作目录之外还够得着哪些，逐个交出去', async () => {
    const args = await claudeArgs({
      level: 'workspace-write',
      extraDirs: ['/data/inbox', '/repo'],
    });

    expect(args.filter((one) => one === '--add-dir')).toHaveLength(2);
    expect(args).toContain('/data/inbox');
    expect(args).toContain('/repo');
  });

  it('思考档位跟着档案走，没写就一个参数都不加', async () => {
    expect(await claudeArgs(undefined, 'high')).toContain('--effort');
    expect(await claudeArgs(undefined, 'high')).toContain('high');
    expect(await claudeArgs()).not.toContain('--effort');
  });
});

describe('Codex 的授权档位', () => {
  async function codexSandbox(access?: ExternalAccess): Promise<unknown> {
    const requests: Record<string, unknown>[] = [];
    const supervisor = fakeProcess((launch, input) => {
      const request = JSON.parse(input) as Record<string, unknown>;
      requests.push(request);
      if (request.method === 'initialize') {
        output(launch, { id: request.id, result: {} });
      }
      if (request.method === 'thread/start') {
        output(launch, { id: request.id, result: { thread: { id: 'thread-1' } } });
      }
      if (request.method === 'turn/start') {
        output(launch, { id: request.id, result: { turn: { id: 'turn-1' } } });
        output(launch, {
          method: 'turn/completed',
          params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } },
        });
      }
    });
    await createCodexAdapter(supervisor, { PATH: 'p' }).run({
      profile: { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
      cwd: process.cwd(),
      prompt: '干活',
      signal: new AbortController().signal,
      async emit() {},
      ...(access === undefined ? {} : { access }),
    });
    const start = requests.find((one) => one.method === 'thread/start');
    return (start?.params as Record<string, unknown> | undefined)?.sandbox;
  }

  async function codexStart(access?: ExternalAccess): Promise<unknown> {
    const requests: Record<string, unknown>[] = [];
    const supervisor = fakeProcess((launch, input) => {
      const request = JSON.parse(input) as Record<string, unknown>;
      requests.push(request);
      if (request.method === 'initialize') {
        output(launch, { id: request.id, result: {} });
      }
      if (request.method === 'thread/start') {
        output(launch, { id: request.id, result: { thread: { id: 'thread-1' } } });
      }
      if (request.method === 'turn/start') {
        output(launch, { id: request.id, result: { turn: { id: 'turn-1' } } });
        output(launch, {
          method: 'turn/completed',
          params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } },
        });
      }
    });
    await createCodexAdapter(supervisor, { PATH: 'p' }).run({
      profile: { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
      cwd: process.cwd(),
      prompt: '干活',
      signal: new AbortController().signal,
      async emit() {},
      ...(access === undefined ? {} : { access }),
    });
    const start = requests.find((one) => one.method === 'thread/start');
    return (start?.params as Record<string, unknown> | undefined)?.config;
  }

  it('不给档位时仍是完全放行', async () => {
    expect(await codexSandbox()).toBe('danger-full-access');
  });

  it('只读与可写各自落到自己那一档', async () => {
    expect(await codexSandbox({ level: 'read-only' })).toBe('read-only');
    expect(await codexSandbox({ level: 'workspace-write' })).toBe('workspace-write');
  });

  /*
   * **额外可达目录走配置覆盖，不是 `--add-dir`。**
   *
   * app-server 的 `ThreadStartParams` 没有这样一个字段，但它有 `config`
   * （`additionalProperties: true`，等价于 CLI 的 `-c` 点路径覆盖），而
   * `SandboxWorkspaceWrite.writable_roots` 收的正是一份目录清单。两者都在本机
   * `codex app-server generate-json-schema` 出来的 schema 里逐字核对过。
   *
   * **只在可写档下给**：只读档整盘可读、放行档没有限制，那两档给了也只是噪音。
   */
  it('可写档把额外目录交成 writable_roots', async () => {
    const config = await codexStart({ level: 'workspace-write', extraDirs: ['/ws', '/data'] });

    expect(config).toEqual({ sandbox_workspace_write: { writable_roots: ['/ws', '/data'] } });
  });

  it('只读档与放行档不写这一格', async () => {
    expect(await codexStart({ level: 'read-only', extraDirs: ['/ws'] })).toBeUndefined();
    expect(await codexStart({ level: 'full', extraDirs: ['/ws'] })).toBeUndefined();
  });

  it('没有额外目录时一个字都不加', async () => {
    expect(await codexStart({ level: 'workspace-write' })).toBeUndefined();
  });
});

/**
 * **Gemini 的三档与另外两家一一对应**，参数在本机 `gemini --help` 上逐字核对过：
 * `--approval-mode` 的 choices 是 `default` / `auto_edit` / `yolo` / `plan`，其中
 * `plan` 明写着 read-only mode；额外目录那一格叫 `--include-directories`。
 */
describe('Gemini 的授权档位', () => {
  async function geminiArgs(access?: ExternalAccess): Promise<readonly string[]> {
    const supervisor = fakeProcess((launch) => {
      output(launch, { type: 'result', subtype: 'success', is_error: false });
    });
    await createGeminiAdapter(supervisor, { PATH: 'p' }).run({
      profile: {
        id: 'gemini',
        name: 'Gemini CLI',
        provider: 'gemini',
        command: 'gemini',
        enabled: true,
      },
      cwd: process.cwd(),
      prompt: '干活',
      signal: new AbortController().signal,
      async emit() {},
      ...(access === undefined ? {} : { access }),
    });
    return supervisor.launches[0]?.args ?? [];
  }

  it('不给档位时一字不变：仍是 yolo', async () => {
    const args = await geminiArgs();

    expect(args).toContain('yolo');
    expect(args).not.toContain('--include-directories');
  });

  it('只读的成员落到 plan，那一档才是真的只读', async () => {
    const args = await geminiArgs({ level: 'read-only' });

    expect(args).toContain('plan');
    expect(args).not.toContain('yolo');
  });

  it('可写的成员落到 auto_edit，仍然不是全部放行', async () => {
    const args = await geminiArgs({ level: 'workspace-write' });

    expect(args).toContain('auto_edit');
    expect(args).not.toContain('yolo');
  });

  it('显式选了完全放行才给 yolo', async () => {
    expect(await geminiArgs({ level: 'full' })).toContain('yolo');
  });

  it('额外目录逐个交出去', async () => {
    const args = await geminiArgs({ level: 'workspace-write', extraDirs: ['/ws', '/data'] });

    expect(args.filter((one) => one === '--include-directories')).toHaveLength(2);
    expect(args).toContain('/ws');
    expect(args).toContain('/data');
  });
});

/*
 * **「不弹窗」那一格必须在，它才是"一次拦下就是一次拒绝"的兑现处。**
 *
 * `claude --help` 对它的原话：`--permission-prompts none`——
 * *nobody: anything that would prompt is **denied automatically**;
 * the permission mode still decides everything else*。缺省是 `host`，
 * 而 `-p` 这条路上既没有 SDK host、也没给 `--permission-prompt-tool`：
 * 回落到 `host` 的结果要么挂着等一个不会来的答复、要么报错，**都不是"拒绝"**。
 *
 * 这一格在把成员执行迁进本插件时被**无声丢掉了**（`main` 的 `agent-delegate.ts`
 * 里它与 `--permission-mode` 是成对出现的），而当时那条名叫「只读的成员真的只读」
 * 的用例照样是绿的——它断的是 argv 里有没有 `dontAsk`，那是**参数拼装层**；
 * 而缺陷在**进程实际权限层**。丢掉这一格不改变 argv 里有没有 `dontAsk`。
 *
 * 所以这一条断的是那一对**一起**在，且四档一档不落——完全放开那一档也要有：
 * 它此刻确实不会弹窗，但那是 `bypassPermissions` 的性质，不是这条路自己的保证；
 * 哪天档位算错了，这一格是最后一道「拦下即拒绝」。
 */
it.each(['read-only', 'workspace-write', 'full'] as const)(
  '%s 档都带着「会弹窗的一律自动拒绝」，权限档不是唯一的那道闸',
  async (level) => {
    const args = await claudeArgs({ level });
    const at = args.indexOf('--permission-prompts');

    expect(at).toBeGreaterThanOrEqual(0);
    expect(args[at + 1]).toBe('none');
  },
);

it('不带授权档（直接 @ 那一条路）同样带着它', async () => {
  const args = await claudeArgs(undefined);
  const at = args.indexOf('--permission-prompts');

  expect(at).toBeGreaterThanOrEqual(0);
  expect(args[at + 1]).toBe('none');
});
