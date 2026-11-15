/**
 * 控制面的三个可观测性方法（`topos-observability` tasks §8）。
 *
 * 折叠本身是 core 的纯函数，已经有自己的用例。这里守的是**宿主这一层独有的那几件事**：
 * 遍历怎么做的、跨会话怎么折的、子会话读没读进来。它们一条都不在 core 的射程里。
 */
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { openSessionLog, SYSTEM_CONFIG_KEY } from '@topos/core';
import type { SessionEvent } from '@topos/core';
import type { SessionStats } from '@topos/core/observability';
import type { DoctorFacts } from '@topos/doctor';
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { doctorCheck } from '@/doctor-check.js';
import type { ToposHost } from '@/host.js';
import type { JsonRpcResponse } from '@/types.js';

import { openWorkspace, provisionModel, SAMPLE_PROFILE, withHost } from './support.js';

const HOUR = 3_600_000;

interface StatsOverview {
  readonly workspaces: number;
  readonly conversations: number;
  readonly stats: SessionStats;
  readonly unreadable: readonly { readonly workspaceId: string; readonly sessionId?: string }[];
}

/** 取成功结果。**失败时直接把错误亮出来**，别让断言变成一句 undefined 对不上。 */
function resultOf<T>(response: JsonRpcResponse): T {
  if (!('result' in response)) {
    throw new Error(`RPC 失败：${JSON.stringify(response)}`);
  }
  return response.result as T;
}

function usageOf(input: number, output: number) {
  return {
    inputTokens: input,
    outputTokens: output,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    turns: 1,
    wallMs: 1,
  };
}

/** 一次完整的运行：开头 `run.model`、中间两条轮次留痕与一次工具调用、收尾 `run.settled`。 */
function runEvents(runId: string, startedAt: number, usage: ReturnType<typeof usageOf>) {
  return [
    { type: 'run.model', runId, model: 'demo', profileId: 'p1' },
    {
      type: 'session.notice',
      level: 'info',
      message: '起',
      code: 'topos.turn.started',
      at: startedAt,
    },
    { type: 'user.message', text: '干活' },
    {
      type: 'assistant.message',
      text: '好',
      toolCalls: [{ callId: `${runId}-c1`, name: 'Read' }],
    },
    { type: 'tool.result', callId: `${runId}-c1`, name: 'Read', output: 'ok' },
    {
      type: 'session.notice',
      level: 'info',
      message: '收',
      code: 'topos.turn.ended',
      at: startedAt + 1_000,
    },
    { type: 'run.settled', runId, status: 'ok', usage, steps: 1 },
  ] as const satisfies readonly SessionEvent[];
}

async function writeSession(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
  events: readonly SessionEvent[],
): Promise<void> {
  const workspace = await host.workspaceOf(workspaceId);
  await openSessionLog({ store: workspace.events, sessionId }).append(events);
}

/**
 * 把一份已经落好的会话日志弄坏：往分片末尾追一行解析不了的东西。
 *
 * 这是**真实的损坏形态**——JSONL 是按行追加的，断电 / 磁盘满 / 进程被杀都会在末尾
 * 留下半行。分片名不在这里抄字面量，问布局要（与 `listSessionIds` 同源）。
 */
async function corruptSession(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
): Promise<void> {
  const segment = host.process.layout.session(host.userId, workspaceId, sessionId).eventsSegment(0);
  await appendFile(segment, '{ 这不是 JSON\n');
}

/**
 * 造一个**打不开的工作区**：只有一份坏掉的清单，没有别的。
 *
 * 不能拿 `openWorkspace` 建完再弄坏它——`workspaceOf` 带缓存，建的那一次已经把
 * 好的上下文塞进去了，后面再怎么改盘上的字节都读不到。
 */
async function plantBrokenWorkspace(host: ToposHost, workspaceId: string): Promise<void> {
  const manifest = host.process.layout.workspace(host.userId, workspaceId).manifest;
  await mkdir(path.dirname(manifest), { recursive: true });
  await writeFile(manifest, '{ 这也不是 JSON');
}

/**
 * **一份日志没读出来，用户得看得见。**
 *
 * 「一个坏掉的会话不该让整份统计消失」这条政策是对的，但它此前没有第二条路：
 * `readSessionRecords` 的裸 `catch` 回空数组，于是 `foldStats([])` 报 `sessions: 0`，
 * 而 `conversations` 是**先按 sessionId 数的**、根本没读日志。用户看到的是
 * 「对话次数 16 / 会话总数 9」，而资料页的说明文字正好会告诉他这两个数字本来就
 * 该不等（一个含派生一个不含）——真正的数据缺失被一句合理的解释盖住了。
 *
 * 判据落在**结构化的字段**上（`RUN_INSPECT_ISSUES` 同一条规矩：报码不报文案），
 * 措辞留给 app。
 */
describe('stats.overview 的静默缺失', () => {
  it('读不出来的那份日志被记名报出来，而不是当成一个空会话折进去', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await writeSession(host, 'w1', 's1', runEvents('r1', 0, usageOf(10, 1)));
      await writeSession(host, 'w1', 's2', runEvents('r2', HOUR, usageOf(20, 2)));
      await corruptSession(host, 'w1', 's2');

      const overview = resultOf<StatsOverview>(
        await dispatchControl(host, { jsonrpc: '2.0', id: 1, method: 'stats.overview' }),
      );

      expect({
        // 日志在盘上、对话真的发生过，所以它照样算一次对话。
        conversations: overview.conversations,
        // 但它的 token 一个都没折进来，这件事必须说得出口。
        sessions: overview.stats.sessions,
        inputTokens: overview.stats.tokens.inputTokens,
        unreadable: overview.unreadable,
      }).toEqual({
        conversations: 2,
        sessions: 1,
        inputTokens: 10,
        unreadable: [{ workspaceId: 'w1', sessionId: 's2' }],
      });
    });
  });

  it('整个打不开的工作区也报出来——它底下有几个会话根本无从知道', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await writeSession(host, 'w1', 's1', runEvents('r1', 0, usageOf(10, 1)));
      await plantBrokenWorkspace(host, '坏掉的');

      const overview = resultOf<StatsOverview>(
        await dispatchControl(host, { jsonrpc: '2.0', id: 1, method: 'stats.overview' }),
      );

      expect({
        workspaces: overview.workspaces,
        // 只占一条，且**没有 `sessionId`**——那正是"底下有几个会话无从知道"的表达。
        unreadable: overview.unreadable,
      }).toEqual({
        workspaces: 2,
        unreadable: [{ workspaceId: '坏掉的' }],
      });
    });
  });
});

describe('doctor.check', () => {
  /**
   * 三组事实都要**结构化**地回出来：档位、缺项、扩展能力清单。
   *
   * 沙箱那一档报的是**运行时实际要求的那一个**（`HOST_REQUIRED_ENFORCEMENT`），
   * 不是这里另写一个字面量——自检说达标而运行时按另一档装工具，是最能误导人的
   * 那种不一致，且没有任何东西会报错。
   */
  it('没配模型时端点缺项逐项报出来，插件诊断与沙箱档位照样有结论', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);

      const facts = resultOf<DoctorFacts>(
        await dispatchControl(host, { jsonrpc: '2.0', id: 1, method: 'doctor.check' }),
      );

      expect({
        configured: facts.endpoint.configured,
        missing: [...facts.endpoint.missing],
        // 没配全时**一个请求都不发**，所以连通性是"不知道"，不是 false。
        reachable: facts.endpoint.reachable,
        endpointSources: facts.endpoint.sources.baseUrl,
        workspaceSource: facts.endpoint.sources.workspaceId,
        required: facts.sandbox.required,
        diagnosticCount: facts.diagnostics.length,
        diagnosticsHaveStatus: facts.diagnostics.every((item) => item.status.length > 0),
      }).toEqual({
        configured: false,
        // 凭据不进这张单子：本地端点不校验它，缺它不算「这台机器跑不了模型」。
        missing: ['baseUrl', 'model'],
        reachable: undefined,
        endpointSources: 'default',
        workspaceSource: 'file',
        required: 'partial',
        diagnosticCount: 0,
        diagnosticsHaveStatus: true,
      });
    });
  });

  /**
   * **设置解析是宿主的活，而桌面这边解析的是 `config.json` 的模型档案。**
   *
   * 拿命令行那套（环境变量 + `cli/config.json`）来解释桌面的配置，会给出一份看着
   * 正常、内容却答非所问的报告：用户在界面上配好了模型，自检却说"未配置"。
   * 判据落在**探针真的收到了档案里那个地址**上，而不是"有没有调过探针"。
   */
  it('端点地址取自模型档案，探到的就是档案里那一个', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await provisionModel(host);
      const probed: string[] = [];

      const facts = await doctorCheck(host, {
        probeEndpoint: async (baseUrl) => {
          probed.push(baseUrl);
          return { ok: true, detail: 'HTTP 200' };
        },
      });

      expect({
        probed,
        configured: facts.endpoint.configured,
        missing: [...facts.endpoint.missing],
        reachable: facts.endpoint.reachable,
        source: facts.endpoint.sources.model,
      }).toEqual({
        probed: [SAMPLE_PROFILE.baseUrl],
        configured: true,
        missing: [],
        reachable: true,
        source: 'file',
      });
    });
  });

  it('Bearer 渠道只缺密钥时不把已配置的端点和模型一并报成缺失', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.process.docs.write(
        SYSTEM_CONFIG_KEY,
        JSON.stringify({
          version: 2,
          workspaces: [],
          models: {
            currentId: 'p1',
            bindings: {},
            channels: [
              {
                id: 'c1',
                displayName: '需要认证的渠道',
                protocol: 'openai-compatible',
                baseUrl: 'https://api.openai.com/v1',
                auth: 'bearer',
              },
            ],
            profiles: [
              {
                id: 'p1',
                channelId: 'c1',
                displayName: '默认配置',
                remoteModelId: 'chat-model',
                purpose: 'chat',
                inputModalities: ['text'],
                outputModalities: ['text'],
                defaults: { purpose: 'chat' },
                fillUsage: [],
              },
            ],
            channelSecrets: {},
          },
        }),
      );

      const facts = await doctorCheck(host, {
        probeEndpoint: async () => ({ ok: true, detail: '不应调用' }),
      });

      expect(facts.endpoint.configured).toBe(false);
      expect([...facts.endpoint.missing]).toEqual(['apiKey']);
      expect(facts.endpoint.sources.baseUrl).toBe('file');
      expect(facts.endpoint.sources.model).toBe('file');
      expect(facts.endpoint.sources.apiKey).toBe('default');
    });
  });
});

describe('run.inspect', () => {
  /*
   * 「递归汇总派生会话的 token、自己烧的与含派出去的分开给」依赖真实插件登记的派生会话记号，
   * 硬切 C5 后搬进验收包（`plugin-acceptance/test/host/derived-session-wire.test.ts`）。
   */

  /**
   * **「日志坏了」不是「没有这次运行」。**
   *
   * `runInspect` 此前走 `readSessionRecords` 那条吞错的路：读失败 → `[]` →
   * `inspectRun` 必然回 `undefined` → 抛出「会话 s-xxx 的日志里没有运行 r-xxx」。
   * 日志明明在盘上、明明有这次运行，只是有一行解析不了，而那句话把用户指向
   * 「台账记错了 / 客户端有 bug」——第三件事落进了第一件的说法里。
   *
   * 「一个坏会话不该让整份统计消失」这条理由在这条路上**不适用**：用户点的就是
   * 这一条会话，没有别的会话会被连坐。`runInspect` 本来就已经在读日志之外单独调了
   * `workspaceOf`，工作区打不开时是真抛的——只差把日志读失败也放出来。
   *
   * 判据是**否定式**的：不看抛出的是哪个码，只钉死它**不是** `RUN_NOT_FOUND`。
   * 正面钉住某个具体错误码等于把 `@topos/core` 的存储错误分类抄进宿主的用例里。
   */
  it('日志坏了时抛的不是「没有这次运行」——那是三件事里的另一件', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await writeSession(host, 'w1', 's1', runEvents('r1', 0, usageOf(1, 1)));
      await corruptSession(host, 'w1', 's1');

      const response = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'run.inspect',
        params: { sessionId: 's1', runId: 'r1' },
      });

      expect('error' in response).toBe(true);
      expect('error' in response ? response.error.data : undefined).not.toEqual({
        code: 'RUN_NOT_FOUND',
      });
    });
  });

  it('日志里没有那个 runId 时报错，而不是回一份全零的明细', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await writeSession(host, 'w1', 's1', runEvents('r1', 0, usageOf(1, 1)));

      const response = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'run.inspect',
        params: { sessionId: 's1', runId: 'nope' },
      });

      expect('error' in response ? response.error.data : undefined).toEqual({
        code: 'RUN_NOT_FOUND',
      });
    });
  });
});
