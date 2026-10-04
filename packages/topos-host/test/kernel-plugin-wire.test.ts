/**
 * **桌面宿主也把内核级插件装了起来**：`<home>/plugins/` 里的一个真包 →
 * 授信 → import → 它贡献的工具出现在**模型这一次请求的工具表里**。
 *
 * 判据落在传输层收到的请求上，与 `capability-wire.test.ts` 同一条理由：那是模型
 * 真正看见的那一份（`agent.tools` 不作数，core 那边修过一个两者不一致的缺陷）。
 *
 * 这条用例存在的理由是本仓的一条旧账：整条授信链在 core 里完整、有用例、有导出，
 * 而**两个组合根一个都没调用它**——把 `run-wiring.ts` 里那一行删掉，这条要当场红。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import subagentPlugin from '@test-plugin/subagent';
import workPlugin from '@test-plugin/work';

import type { ToposHost } from '@/host.js';
import { FABRICATED_DIGEST_MAX, fabricatedProjectionSink } from '@/kernel-plugins.js';

import { openWorkspace, provisionModel, withHost } from './support.js';
import { contributionsOf } from './plugin-contribution-fixture.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/**
 * 第一次请求问一次「有谁可派」，第二次说一句话收场。
 *
 * **为什么要走这一步**：专家名单已经不在系统提示词里了（实测 7,762 字符、每轮必发，
 * 而绝大多数轮次一个专家都不派），改成模型按需检索。于是"插件的专家进没进得了模型
 * 手上"这个判据的观察点也跟着挪：从第一次请求的系统消息，挪到**第二次请求的历史**。
 */
function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  let asked = false;
  return {
    id: 'recording',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: `m${String(requests.length)}` };
      if (asked) {
        yield { type: 'text_delta', text: '好' };
        yield { type: 'stop', reason: 'end_turn' };
      } else {
        asked = true;
        yield { type: 'tool_call_start', callId: 'c1', name: 'subagent_experts' };
        yield { type: 'tool_call_input_delta', callId: 'c1', partialJson: '{}' };
        yield { type: 'tool_call_end', callId: 'c1' };
        yield { type: 'stop', reason: 'tool_use' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/**
 * 在 `<home>/plugins/<id>/` 下种一个**真的能被 import 的**内核插件。
 *
 * 入口是独立的 `.mjs`，引不到 `@topos/core`——那正是它在真机上的形态：
 * 它拿得到的一切都来自 `activate(registry)` 那一个入参。
 */
function plantPlugin(home: string, id: string, toolName: string): void {
  const root = path.join(home, 'plugins', id);
  mkdirSync(root, { recursive: true });
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: id,
      version: '1.0.0',
      toposKernel: { entry: 'index.mjs', registers: { tools: [toolName] } },
    }),
  );
  writeFileSync(
    path.join(root, 'index.mjs'),
    'export function activate(registry) {\n' +
      '  registry.addToolExtension(() => [\n' +
      '    {\n' +
      `      name: '${toolName}',\n` +
      "      description: '插件自带的检索工具',\n" +
      "      inputSchema: { type: 'object', properties: {}, required: [] },\n" +
      "      execute: async () => ({ ok: true, output: '' }),\n" +
      '    },\n' +
      '  ]);\n' +
      '}\n',
  );
}

/**
 * 在 `<home>/plugins/<id>/` 下种一个**只贡献专家**的内核插件。
 *
 * 它一个工具都不注册——从前这样的包连清单解析都过不去（"三张表全空即拒"），
 * 而 `topos-expert-market` D2 的整条分发路径压在它身上。
 */
function plantExpertPlugin(home: string, id: string, expert: string, about: string): void {
  const root = path.join(home, 'plugins', id);
  mkdirSync(root, { recursive: true });
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: id,
      version: '1.0.0',
      toposKernel: { entry: 'index.mjs', registers: { experts: [expert] } },
    }),
  );
  const config = JSON.stringify({ name: expert, description: about, tools: [] });
  writeFileSync(
    path.join(root, 'index.mjs'),
    'export function activate(registry) {\n' +
      `  const body = ${JSON.stringify(config)};\n` +
      '  registry.addExpertSource({\n' +
      `    load: async (name) => (name === '${expert}' ? body : null),\n` +
      `    list: async () => ['${expert}'],\n` +
      '  });\n' +
      '}\n',
  );
}

interface RunOutcome {
  readonly tools: readonly string[];
  /** 模型这一次收到的系统提示词全文。**专家名单已经不在这里了**（见下）。 */
  readonly system: string;
  /** 模型问过一次 `subagent_experts` 之后，它手上真正拿到的那些字节。 */
  readonly fetched: string;
  readonly notices: readonly string[];
  readonly asked: number;
}

/** 起一次真运行，把模型收到的工具名与插件加载留痕一并交出来。 */
async function runWithPlugin(options: {
  readonly plant?: (home: string) => void;
  readonly approve?: boolean | undefined;
  readonly sessions?: readonly string[];
}): Promise<RunOutcome> {
  const transport = recordingTransport();
  const notices: string[] = [];
  const approve = options.approve;
  const confirm = approve === undefined ? undefined : vi.fn(async (): Promise<boolean> => approve);
  const pluginContributions = await contributionsOf([
    { id: '@topos/plugin-work', module: workPlugin },
    { id: '@topos/plugin-subagent', module: subagentPlugin },
  ]);
  await withHost(
    async (host: ToposHost) => {
      await provisionModel(host);
      await openWorkspace(host);
      for (const sessionId of options.sessions ?? ['s-plugin']) {
        // eslint-disable-next-line no-await-in-loop -- 两轮必须真的一前一后：
        // 第二轮要证明的正是"账本已经记下了，不再问第二遍"。
        await host.createSession(sessionId, 'w1');
        // eslint-disable-next-line no-await-in-loop -- 同上。
        await host.submit(sessionId, '干点活', 'workspace-write');
        // eslint-disable-next-line no-await-in-loop -- 同上。
        await new Promise<void>((resolve) => {
          const stop = host.onEnvelope((envelope) => {
            if (envelope.type === 'status' && envelope.phase === 'idle') {
              stop();
              resolve();
            }
          });
        });
      }
    },
    {
      transport,
      ...(options.plant === undefined ? {} : { seed: options.plant }),
      ...(confirm === undefined ? {} : { pluginTrust: confirm }),
      onPluginNotice: (line: string) => notices.push(line),
      pluginContributions,
    },
  );
  return {
    tools: (transport.requests[0]?.tools ?? []).map((tool) => tool.name),
    system: JSON.stringify(
      transport.requests[0]?.messages.find((message) => message.role === 'system') ?? {},
    ),
    fetched: JSON.stringify(transport.requests[1]?.messages ?? []),
    notices,
    asked: confirm?.mock.calls.length ?? 0,
  };
}

describe('桌面宿主组合根：内核插件装到模型面前', () => {
  it('用户点头之后，插件贡献的工具出现在模型这一次的工具表里', async () => {
    const outcome = await runWithPlugin({
      plant: (home) => plantPlugin(home, 'acme', 'acme_search'),
      approve: true,
    });

    expect(outcome.tools).toContain('acme_search');
  });

  it('没人点头就一个字节都不加载：磁盘上放一个包不等于它能跑', async () => {
    const outcome = await runWithPlugin({
      plant: (home) => plantPlugin(home, 'acme', 'acme_search'),
      approve: false,
    });

    expect(outcome.tools).not.toContain('acme_search');
  });

  it('宿主给不出确认通道时同样不加载，且**说出为什么**——拒绝是默认', async () => {
    const outcome = await runWithPlugin({
      plant: (home) => plantPlugin(home, 'acme', 'acme_search'),
    });

    expect(outcome.tools).not.toContain('acme_search');
    expect(outcome.notices).toEqual([expect.stringContaining('PLUGIN_UNTRUSTED')]);
  });

  it('加载成功也逐次留痕：三方代码拿到了 core 的全部权限，不该只在点头那次说一遍', async () => {
    const outcome = await runWithPlugin({
      plant: (home) => plantPlugin(home, 'acme', 'acme_search'),
      approve: true,
    });

    expect(outcome.notices).toEqual([expect.stringContaining('PLUGIN_KERNEL_LOADED')]);
  });

  it('一个进程只装一次：第二次提交不重新 import，也不重新问一遍', async () => {
    const outcome = await runWithPlugin({
      plant: (home) => plantPlugin(home, 'acme', 'acme_search'),
      approve: true,
      sessions: ['s-plugin-a', 's-plugin-b'],
    });

    expect(outcome.asked).toBe(1);
    expect(outcome.notices).toHaveLength(1);
  });

  it('一个插件都没装的机器上安静地什么都不做', async () => {
    const outcome = await runWithPlugin({ approve: true });

    expect(outcome.notices).toEqual([]);
    expect(outcome.tools).toContain('work_create');
  });
});

/**
 * **判据是「它的专家真的出现在 `expertCatalogOf` 的输出里」**，不是「插件装得进」。
 *
 * 两者之间隔着整个注册面：清单过了、插件页上有它、卡片念得出它的名字，而模型手上
 * 一个专家都没有。
 *
 * **断言落在模型问过一次 `subagent_experts` 之后它手上的那些字节上**——名单已经不在
 * 系统提示词里了（实测 7,762 字符、每轮必发），改成按需检索。把 `run-wiring.ts` 里
 * `expertsWithPlugins` 那一层拆掉，这条照样当场红：观察点挪了，守的东西一个字没变。
 */
describe('桌面宿主组合根：只贡献专家的插件，它的专家进得了模型的专家清单', () => {
  it('用户点头之后，模型问一次 subagent_experts 就拿得到这个插件带来的专家', async () => {
    const outcome = await runWithPlugin({
      plant: (home) =>
        plantExpertPlugin(home, 'acme-experts', 'acme-untrusted-expert', '只读地看图'),
      approve: true,
    });

    expect(outcome.fetched).toContain('acme-untrusted-expert');
    expect(outcome.fetched).toContain('只读地看图');
  });

  /**
   * **另一半：它不在每轮必发的那段文本里。**
   *
   * 与上一条一起才说得出这一刀干了什么——名单没有消失，只是从"每轮都发"变成
   * "要了才发"。`system` 取的是第一次请求的系统消息，那时模型还没问过任何东西。
   */
  it('专家名单不在系统提示词里', async () => {
    const outcome = await runWithPlugin({
      plant: (home) =>
        plantExpertPlugin(home, 'acme-experts', 'acme-untrusted-expert', '只读地看图'),
      approve: true,
    });

    expect(outcome.system).not.toContain('acme-untrusted-expert');
  });

  it('没人点头就一个专家都不贡献：专家这条路不绕开授信', async () => {
    const outcome = await runWithPlugin({
      plant: (home) =>
        plantExpertPlugin(home, 'acme-experts', 'acme-untrusted-expert', '只读地看图'),
      approve: false,
    });

    /*
     * **标记词必须是这个插件独有的。** 它此前是 `pixel`，而随仓预制的
     * `ui-designer` 的描述里有 `pixel-perfect`——于是这条断言会对着一段与授信
     * 毫无关系的字节红，把一条真门禁变成噪音。
     */
    expect(outcome.system).not.toContain('acme-untrusted-expert');
  });
});

/**
 * **投影被降级时那条告警。**
 *
 * 守卫本身一直接着（插件的投影器没有不套的选项），但报警出口从前两个组合根都传空参：
 * 三方插件的投影器凭空拼接正文时，那条事件被**静默**丢出模型可见历史。用户的现象是
 * 「这个插件装了，但它那类事件在会话回放里时有时无」，而排障需要的材料一样都没留下。
 */
describe('投影伪造的那条告警说得出材料', () => {
  it('说得出是哪一类事件、有几处凭空生成、以及那几处是什么', () => {
    const said: string[] = [];

    fabricatedProjectionSink((line) => said.push(line))({
      key: 'acme.brief',
      fabricated: ['我编的一句', '我编的第二句'],
    });

    // 断的是**信息量**不是文案：投影键（去哪个插件找）、几处（严重程度）、
    // 以及那几段本身（唯一定位得到问题的东西）。
    expect(said).toHaveLength(1);
    expect(said[0]).toContain('acme.brief');
    expect(said[0]).toContain('2');
    expect(said[0]).toContain('我编的第二句');
  });

  /**
   * **事件正文一个字节都不许进这条告警。**
   *
   * 它是一条会话事件——正文里可能带着用户的提示词，而这条留痕的去处包括插件页与
   * 一份没人管权限的轮转日志。被凭空拼出来的那几段是插件自己造的字，那些才该报。
   */
  it('不把事件正文原样打出去', () => {
    const said: string[] = [];

    fabricatedProjectionSink((line) => said.push(line))({
      key: 'acme.brief',
      fabricated: ['我编的一句'],
      // 结构上多一格，与产线上那份 `FabricatedProjectionNotice` 同形。
      ...{ event: { type: 'acme.brief', secret: '用户的提示词原文' } },
    });

    expect(said.join('')).not.toContain('用户的提示词原文');
  });

  /** 一个坏掉的投影器可以生成任意长的正文，而它落进的是一份有上限的轮转日志。 */
  it('超长的那几段被截断——一条告警不许把别的线索挤出日志', () => {
    const said: string[] = [];

    fabricatedProjectionSink((line) => said.push(line))({
      key: 'acme.brief',
      fabricated: ['编'.repeat(5_000)],
    });

    expect(said[0]?.length).toBeLessThan(FABRICATED_DIGEST_MAX + 400);
  });
});
