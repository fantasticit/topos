/**
 * P2-10 回放契约：真实 Claude Agent SDK（0.3.333）跑在线协议层假进程上。
 *
 *  - 用量应答取脱敏录制 `claude-catalog-1796132881724.jsonl` 第 9 行（无用户消息读取的真实形状）。
 *  - 限流事件取 `claude-stream-1796133520809.jsonl` 第 32 行（`rate_limit_event`，其 `utilization`
 *    是 0.24 这样的比例、`resetsAt` 是秒——与用量方法的 0–100 / ISO 不同，所以只作重读触发器）。
 *
 * 判据是假进程收到的控制请求与启动记录：探测只起一个进程、不送任何用户输入、在主目录、只加载
 * 用户设置；有活动会话时额度在**该会话的进程**上读，不再另起进程。
 */
import { tmpdir } from 'node:os';

import { describe, expect, it, vi } from 'vitest';

import { engineProfile, externalEngineOf } from '@/engine/engines.js';
import type { ProviderEvent, ProviderTurn } from '@/ports.js';
import { createClaudeAdapter } from '@/providers/claude.js';
import { ClaudeQuota } from '@/quota/claude-quota.js';
import { probeClaudeUsage } from '@/quota/claude-usage-probe.js';
import { fakeClaudeCli, flagValue } from '@test/fixtures/engine/fake-claude-cli.js';
import { claudeShape, loadRecording } from '@test/fixtures/engine/recording.js';

const usage = loadRecording(
  'claude-catalog-1796132881724.jsonl',
  '5b96d103dc8acc242971b3b5cb8657893af6eabae0bdcc8e0991f57ae0d2cbef',
).find((line) => line.line === 9)!.data;
const stream = loadRecording(
  'claude-stream-1796133520809.jsonl',
  'decc22b125936f41a3e355f017b15bc2d7887959d05fc577aad1c6806f0c22a4',
  { fields: ['thinking', 'signature'], shape: claudeShape },
).filter((line) => line.event === 'sdk-event');
const RESETS_AT = Date.parse('2026-12-03T06:00:00.036821+00:00');
const home = tmpdir();

const usageControls = (process: { readonly controls: Record<string, unknown>[] }) =>
  process.controls.filter((request) => request.subtype === 'get_usage');

describe('无活动会话：起一次不发消息的受监督进程读额度', () => {
  it('只起一个进程、不送用户输入、主目录、只加载用户设置，读完即停', async () => {
    const cli = fakeClaudeCli({
      onControl: (_process, request) =>
        request.subtype === 'get_usage' ? { ok: usage } : undefined,
    });

    const read = await probeClaudeUsage({ supervisor: cli, env: {}, command: 'claude', cwd: home });

    expect(read).toEqual(usage);
    expect(cli.launches).toHaveLength(1);
    const [launch] = cli.launches;
    expect(launch?.command).toBe('claude');
    expect(launch?.cwd).toBe(home);
    expect(flagValue(launch!.args, '--setting-sources')).toBe('user');
    const process = cli.processes[0]!;
    expect(process.userMessages).toHaveLength(0);
    expect(usageControls(process)).toEqual([{ subtype: 'get_usage', skip_behaviors: true }]);
    await vi.waitFor(() => expect(process.exited).toBe(true));
  });

  it('用量请求被拒绝：读取失败抛出，进程照样停掉', async () => {
    const cli = fakeClaudeCli({
      onControl: (_process, request) =>
        request.subtype === 'get_usage' ? { error: 'unsupported' } : undefined,
    });

    await expect(
      probeClaudeUsage({ supervisor: cli, env: {}, command: 'claude', cwd: home }),
    ).rejects.toThrow();
    await vi.waitFor(() => expect(cli.processes[0]?.exited).toBe(true));
  });

  it('平台拒绝启动：读取失败，由额度判为暂不可用', async () => {
    const cli = fakeClaudeCli({ launchError: new Error('denied') });
    const quota = new ClaudeQuota({
      sourceId: 'anthropic',
      now: () => RESETS_AT - 60_000,
      probe: () => probeClaudeUsage({ supervisor: cli, env: {}, command: 'claude', cwd: home }),
    });

    await expect(quota.snapshot()).resolves.toEqual({
      sourceId: 'anthropic',
      state: 'unavailable',
    });
  });
});

describe('有活动会话：额度在该会话的 Query 上读，限流事件触发重读', () => {
  function sessionTurn(events: ProviderEvent[]): ProviderTurn {
    return {
      profile: engineProfile(externalEngineOf('claude-cli')!, 'claude-opus-4-8'),
      cwd: home,
      prompt: '',
      preparePrompt: async () => '运行两段输出的命令',
      sessionKey: 'task-quota',
      signal: new AbortController().signal,
      access: { level: 'full' },
      emit: async (event) => {
        events.push(event);
      },
    };
  }

  it('录制里的限流事件让会话进程读一次用量，之后询问直接用这次结果，不起探测进程', async () => {
    const cli = fakeClaudeCli({
      onUser: (process) => {
        for (const line of stream) {
          process.send(line.data);
        }
      },
      onControl: (_process, request) => {
        if (request.subtype === 'get_usage') {
          return { ok: usage };
        }
        return request.subtype === 'get_task_output' ? { error: 'unavailable' } : undefined;
      },
    });
    const probe = vi.fn(async () => usage);
    const quota = new ClaudeQuota({
      sourceId: 'anthropic',
      now: () => RESETS_AT - 3_600_000,
      probe,
    });
    const adapter = createClaudeAdapter(cli, {}, { observer: quota });
    const events: ProviderEvent[] = [];

    const result = await adapter.run(sessionTurn(events));
    expect(result.status).toBe('completed');
    const process = cli.processes[0]!;
    await vi.waitFor(() => expect(usageControls(process)).toHaveLength(1));

    await expect(quota.snapshot()).resolves.toMatchObject({
      state: 'available',
      remainingPercent: 75,
      resetsAt: RESETS_AT,
    });
    expect(usageControls(process)).toHaveLength(1);
    expect(cli.launches).toHaveLength(1);
    expect(probe).not.toHaveBeenCalled();

    await adapter.dispose?.();
  });

  it('会话关闭后：额度不再找已关的 Query，改走探测', async () => {
    const cli = fakeClaudeCli({
      onUser: (process) => {
        for (const line of stream) {
          process.send(line.data);
        }
      },
      onControl: (_process, request) =>
        request.subtype === 'get_task_output' ? { error: 'unavailable' } : undefined,
    });
    let now = RESETS_AT - 3_600_000;
    const probe = vi.fn(async () => usage);
    const quota = new ClaudeQuota({ sourceId: 'anthropic', now: () => now, probe });
    const adapter = createClaudeAdapter(cli, {}, { observer: quota });
    await adapter.run(sessionTurn([]));
    await adapter.dispose?.();
    now += 120_000;

    await expect(quota.snapshot()).resolves.toMatchObject({ remainingPercent: 75 });
    expect(probe).toHaveBeenCalledTimes(1);
  });
});
