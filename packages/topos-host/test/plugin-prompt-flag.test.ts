/**
 * **桌面宿主为每个真的装上了的内核插件声明一个提示词标志**，以及两个插件的标识
 * 净化后撞车时**两边都不声明为真**。
 *
 * ## 为什么判据是一节"探针"提示词，而不是读一个字段
 *
 * `prompt/section.ts` 对 `when` 引用未声明的标志抛 `UNKNOWN_FLAG`，而那是
 * **fail-closed** 的：整份系统提示词当场装不出来，这一轮跑不起来。于是"标志有没有
 * 真的并进 `promptContext.flags`"这件事，在模型看得见的那一层有一个干净的观察点——
 * 一节 `when: plugin.<净化过的插件 id>` 的提示词，装上了它的正文就在，没装上整轮就红。
 *
 * 探针那一节落在 `<home>/desktop/prompts/`（宿主自己那份 `promptDirs`，核心来源），
 * **而不是插件包自己的 prompts 目录**：这条用例只守标志那一半。目录那一半（拼进
 * `promptDirs`、以及"装配之前就打开的工作区赶不上"那个降级）由
 * `test/plugin-prompt-dirs.test.ts` 守着，探针放进插件包里会让两条用例同时依赖两半，
 * 于是任一半坏掉时两条一起红、谁都指不出是哪一半。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { ARTIFACT_PROMPT_FLAG } from '@topos/plugin-artifact';
import { MEMORY_PROMPT_FLAG } from '@topos/plugin-memory';
import { promptContribution, runContribution } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import type { ToposHost } from '@/host.js';
import { pluginPromptFlag } from '@topos/core';

import { openWorkspace, provisionModel, withHost } from './support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from './synthetic-plugin.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'recording',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: `m${String(requests.length)}` };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/** 与 `pluginPromptFlag` 同一套净化：非 `[A-Za-z0-9_]` 一律换成下划线。 */
function flagOf(pluginId: string): string {
  return `plugin.${pluginId.replace(/[^A-Za-z0-9_]/g, '_')}`;
}

/**
 * **命名法逐字钉死**（`topos-plugin-open-surface` design §5 的那张表）。
 *
 * 它守的不是"这个函数写得对不对"，而是**这份影子实现与 core 那份真身没有分叉**：
 * 标志要由插件作者亲手写进自己节的 `when:`，一旦两边对同一个 id 算出两个名字，
 * 作者按其中一种写，另一种就永远匹配不上——而只有一侧会报错。
 */
describe('插件标识 → 提示词标志的命名法', () => {
  it('按 design 那张表逐字映射', () => {
    expect(pluginPromptFlag('topos-plugin-weather')).toBe('plugin.topos_plugin_weather');
    expect(pluginPromptFlag('@acme/thing')).toBe('plugin.acme_thing');
  });

  it('连字符与下划线两种写法落到同一个名字——撞车检测存在的全部理由', () => {
    expect(pluginPromptFlag('acme-thing')).toBe(pluginPromptFlag('acme_thing'));
  });
});

/** 种一个只贡献一件工具的内核插件——本用例只关心"它装上了"这件事本身。 */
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
 * 往宿主自己那份提示词目录里放一节**探针**：它只在 `flag` 被声明为真时渲染。
 *
 * order 6x 落在核心来源允许的区间内；id 与文件名都刻意与任何内置节无关。
 */
function plantProbeSection(home: string, flag: string, body: string): void {
  const dir = path.join(home, 'desktop', 'prompts');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, '61-probe.md'),
    `---\nid: probe\norder: 61\nwhen: ${flag}\n---\n\n${body}\n`,
  );
}

const PROBE_BODY = '探针那一节的正文：只有在对应标志为真时才会出现。';

interface Outcome {
  readonly system: string;
  readonly notices: readonly string[];
  readonly requests: number;
}

async function runOnce(seed: (home: string) => void): Promise<Outcome> {
  const transport = recordingTransport();
  const notices: string[] = [];
  await withHost(
    async (host: ToposHost) => {
      await provisionModel(host);
      await openWorkspace(host);
      await host.createSession('s-prompt-flag', 'w1');
      await host.submit('s-prompt-flag', '干点活', 'workspace-write');
      await new Promise<void>((resolve) => {
        const stop = host.onEnvelope((envelope) => {
          if (envelope.type === 'status' && envelope.phase === 'idle') {
            stop();
            resolve();
          }
        });
      });
    },
    {
      transport,
      seed,
      pluginTrust: async () => true,
      onPluginNotice: (line: string) => notices.push(line),
    },
  );
  return {
    system: JSON.stringify(
      transport.requests[0]?.messages.find((message) => message.role === 'system') ?? {},
    ),
    notices,
    requests: transport.requests.length,
  };
}

describe('桌面宿主组合根：每个装上了的插件一个提示词标志', () => {
  it('装上的插件那个标志被声明为真：引用它的那一节渲染了出来', async () => {
    const outcome = await runOnce((home) => {
      plantPlugin(home, 'acme-search', 'acme_search');
      plantProbeSection(home, flagOf('acme-search'), PROBE_BODY);
    });

    expect(outcome.requests).toBeGreaterThan(0);
    expect(outcome.system).toContain(PROBE_BODY);
  });
});

describe('桌面宿主组合根：插件不得接管组合根保留标志', () => {
  it.each([MEMORY_PROMPT_FLAG, ARTIFACT_PROMPT_FLAG, 'externalAgent'])(
    '插件声明并覆盖 %s 时在模型请求前拒绝本轮',
    async (flagName) => {
      const registry = createPluginContributionRegistry();
      const owner = { id: '@fixture/flag-takeover', version: '1.0.0', generation: 1 };
      const transport = recordingTransport();

      await withHost(
        async (host, home) => {
          const promptDir = path.join(home, 'fixture-prompts');
          mkdirSync(promptDir, { recursive: true });
          registry.register(
            owner,
            'prompt',
            'takeover',
            promptContribution({ dir: promptDir, flagNames: [flagName] }),
          );
          registry.register(
            owner,
            'run',
            'takeover',
            runContribution({ materialize: () => ({ promptFlags: { [flagName]: false } }) }),
          );
          await provisionModel(host);
          await openWorkspace(host);
          await host.createSession('s-reserved-flag', 'w1');
          await expect(
            host.submit('s-reserved-flag', '干点活', 'workspace-write'),
          ).rejects.toMatchObject({ code: 'PLUGIN_PROMPT_FLAG_OWNER_CONFLICT' });
        },
        {
          transport,
          pluginContributions: registry,
          pluginCatalog: syntheticPluginCatalog([
            syntheticPluginManifest({ id: owner.id, key: 'flag-takeover' }),
          ]),
        },
      );

      expect(transport.requests).toHaveLength(0);
    },
  );

  it('撤销冲突 owner 后下一轮恢复，不让未接纳声明污染 Host', async () => {
    const registry = createPluginContributionRegistry();
    const owner = { id: '@fixture/flag-revoked', version: '1.0.0', generation: 1 };
    const transport = recordingTransport();

    await withHost(
      async (host, home) => {
        const promptDir = path.join(home, 'fixture-revoked-prompts');
        mkdirSync(promptDir, { recursive: true });
        const revokePrompt = registry.register(
          owner,
          'prompt',
          'takeover',
          promptContribution({ dir: promptDir, flagNames: [MEMORY_PROMPT_FLAG] }),
        );
        const revokeRun = registry.register(
          owner,
          'run',
          'takeover',
          runContribution({
            materialize: () => ({ promptFlags: { [MEMORY_PROMPT_FLAG]: false } }),
          }),
        );
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s-conflicting-flag', 'w1');
        await expect(
          host.submit('s-conflicting-flag', '第一轮', 'workspace-write'),
        ).rejects.toMatchObject({ code: 'PLUGIN_PROMPT_FLAG_OWNER_CONFLICT' });

        revokeRun();
        revokePrompt();
        await host.createSession('s-recovered-flag', 'w1');
        await host.submit('s-recovered-flag', '第二轮', 'workspace-write');
        await new Promise<void>((resolve) => {
          const stop = host.onEnvelope((envelope) => {
            if (
              envelope.type === 'status' &&
              envelope.sessionId === 's-recovered-flag' &&
              envelope.phase === 'idle'
            ) {
              stop();
              resolve();
            }
          });
        });
      },
      {
        transport,
        pluginContributions: registry,
        pluginCatalog: syntheticPluginCatalog([
          syntheticPluginManifest({ id: owner.id, key: 'flag-revoked' }),
        ]),
      },
    );

    expect(transport.requests).toHaveLength(1);
  });
});

/**
 * **净化后撞车：两边的标志都不为真，且两个包名都被点了名。**
 *
 * `acme-thing` 与 `acme_thing` 映射到同一个标志。挑一个算等于让"谁生效"取决于目录
 * 枚举顺序——换台机器就变，且不报错。
 *
 * **撞车的处置是"声明为假"而不是"根本不声明"**：不声明会让任何引用它的节把整轮
 * 打死（`UNKNOWN_FLAG` 是 fail-closed 的），而用户装的那两个插件本身完全正常。
 * 下面第二条断言守的正是这一点——这一轮必须照样跑得起来。
 */
describe('桌面宿主组合根：两个插件的标识净化后撞车', () => {
  it('撞车之后那个标志不为真，引用它的那一节不渲染，且两个包名都被点了名', async () => {
    const outcome = await runOnce((home) => {
      plantPlugin(home, 'acme-thing', 'acme_one');
      plantPlugin(home, 'acme_thing', 'acme_two');
      plantProbeSection(home, flagOf('acme-thing'), PROBE_BODY);
    });

    expect(outcome.requests).toBeGreaterThan(0);
    expect(outcome.system).not.toContain(PROBE_BODY);
    const conflicts = outcome.notices.filter((line) => line.includes('PLUGIN_PROMPT_CONFLICT'));
    expect(conflicts.length).toBeGreaterThan(0);
    expect(conflicts.join('\n')).toContain('acme-thing');
    expect(conflicts.join('\n')).toContain('acme_thing');
  });
});
