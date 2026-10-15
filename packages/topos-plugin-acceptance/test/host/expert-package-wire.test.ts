/**
 * **专家包在桌面宿主上真的装到了模型面前**（`topos-expert-market` 第 4、5 步）。
 *
 * 前面几层各有各的用例（清单解析、名册、命名空间），但**没有一条能证明它们接上了**
 * ——`orphanJobsOf` 就是有实现、有用例、零调用者的先例。这条落在**模型这一次收到的
 * 请求**上：专家清单在系统提示词里，技能清单也在。
 *
 * 三条判据，各守一个不会报错的失败形态：
 *
 *  1. 清单点了名的成员**进得了模型的专家清单**（第 4 步的落点）；
 *  2. 目录里那份没被点名的草稿**一处都不出现**（"目录里有不算数"）；
 *  3. 没召唤时自带技能**不进技能清单**（第 5 步的作用域），而技能页那句话的数字
 *     照样拿得到——用户的动作是去技能页找。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { parseToposPluginManifest } from '@topos/plugin-contract';
import {
  materializeExpertPackageManifest,
  registerStaticExpertPackageMigrations,
} from '@topos/plugin-runtime';
import { skillPlugin } from '@topos/plugin-skill';
import { migrateLegacyExpertSkills } from '@topos/plugin-skill';
import subagentPlugin from '@test-plugin/subagent';
import workPlugin from '@test-plugin/work';
import teamPlugin from '@test-plugin/team';

import type { ToposHost } from '@/host.js';
import { dispatchControl } from '@/control.js';

import { builtinPlus } from '@host-test/expert-package-fixture.js';
import { contributionsOf } from '@host-test/plugin-contribution-fixture.js';
import { openWorkspace, provisionModel, withHost as platformWithHost } from '@host-test/support.js';
import { OFFICIAL_PLUGIN_CATALOG } from '../fixtures/official-plugin-catalog.js';

/** 本用例要官方插件的真实清单：缺省目录换成桌面发行策略选中的那一份。 */
const withHost: typeof platformWithHost = (run, options = {}) =>
  platformWithHost(run, { pluginCatalog: OFFICIAL_PLUGIN_CATALOG, ...options });

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

const PLUGIN_ID = 'strategy-team';

/**
 * 第一次请求把两份目录都问一遍（`subagent_experts` + 不给 `name` 的 `Skill`），
 * 第二次说一句话收场。
 *
 * **为什么要走这一步**：两份目录已经不在系统提示词里了（每轮必发的 7,762 + 2,287
 * 字符，绝大多数轮次两样都用不上），改成模型按需检索。于是"它们进没进得了模型手上"
 * 这个判据的观察点也跟着挪：从第一次请求的系统消息，挪到**第二次请求的历史**。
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
        for (const [callId, name] of [
          ['c1', 'subagent_experts'],
          ['c2', 'Skill'],
        ] as const) {
          yield { type: 'tool_call_start', callId, name };
          yield { type: 'tool_call_input_delta', callId, partialJson: '{}' };
          yield { type: 'tool_call_end', callId };
        }
        yield { type: 'stop', reason: 'tool_use' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

function agentFile(name: string, body: string): string {
  return ['---', `name: ${name}`, `description: ${name} 干这个`, '---', '', body, ''].join('\n');
}

/** 包种在临时 home 下的普通目录里，经 `HostOptions.expertPackages` 注入。 */
function packageRoot(home: string): string {
  return path.join(home, 'expert-fixtures', PLUGIN_ID);
}

/**
 * 种一个**专家包**：`expert.json` + 一个 `agents` 目录 + 一个 `skills` 目录。
 *
 * `agents/` 里刻意多躺一份**清单没点名**的草稿，`skills/` 里刻意多躺一个
 * **清单没声明**的技能目录——两处都是实物里真有的形态。
 */
function plantExpertPackage(home: string): void {
  const root = packageRoot(home);
  mkdirSync(path.join(root, 'agents'), { recursive: true });
  writeFileSync(
    path.join(root, 'expert.json'),
    JSON.stringify({
      name: PLUGIN_ID,
      version: '1.0.0',
      expertType: 'team',
      agentName: 'pkg-lead',
      agents: './agents/',
      skills: ['./skills/product-playbook'],
      teamInfo: { leadAgent: 'pkg-lead', memberAgents: ['pkg-analyst'] },
    }),
  );
  writeFileSync(path.join(root, 'agents', 'pkg-lead.md'), agentFile('pkg-lead', '你是产品总监。'));
  writeFileSync(
    path.join(root, 'agents', 'pkg-analyst.md'),
    agentFile('pkg-analyst', '你写 PRD。'),
  );
  // **清单没点名**：作者随手放进目录的一份草稿。
  writeFileSync(path.join(root, 'agents', 'pkg-draft.md'), agentFile('pkg-draft', '还没写完。'));
  for (const skill of ['product-playbook', 'undeclared-extra']) {
    mkdirSync(path.join(root, 'skills', skill), { recursive: true });
    writeFileSync(
      path.join(root, 'skills', skill, 'SKILL.md'),
      ['---', `name: ${skill}`, `description: ${skill} 的适用时机`, '---', '', '做法。', ''].join(
        '\n',
      ),
    );
  }
}

interface Outcome {
  readonly system: string;
  /** 模型问过两份目录之后，它手上真正拿到的那些字节。 */
  readonly fetched: string;
}

async function runWithExpertPackage(summon = false, skillBehavior = true): Promise<Outcome> {
  const transport = recordingTransport();
  const pluginContributions = await contributionsOf([
    { id: '@topos/plugin-work', module: workPlugin },
    ...(skillBehavior ? [{ id: '@topos/plugin-skill', module: skillPlugin }] : []),
    { id: '@topos/plugin-subagent', module: subagentPlugin },
    // 召唤带名单的专家包要有能让它协同的提供方在运行（G4 召唤闸）。
    { id: '@topos/plugin-team', module: teamPlugin },
  ]);
  const skillManifest = parseToposPluginManifest(
    readFileSync(path.resolve(process.cwd(), '../topos-plugin-skill/package.json'), 'utf8'),
  );
  registerStaticExpertPackageMigrations(pluginContributions, [
    {
      manifest: skillManifest,
      loadExpertPackageMigration: async () => ({ migrate: migrateLegacyExpertSkills }),
    },
  ]);
  let planted = '';
  await withHost(
    async (host: ToposHost) => {
      await provisionModel(host);
      await openWorkspace(host);
      await host.createSession('s-pkg', 'w1');
      if (summon) {
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 'select-package',
          method: 'summon.select',
          params: {
            workspaceId: 'w1',
            sessionId: 's-pkg',
            provider: 'expert-package',
            id: PLUGIN_ID,
          },
        });
      }
      await host.submit('s-pkg', '干点活', 'workspace-write');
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
      seed: (home: string): void => {
        planted = home;
        plantExpertPackage(home);
      },
      expertPackages: builtinPlus(
        () => [{ id: PLUGIN_ID, root: packageRoot(planted) }],
        (source, text) => materializeExpertPackageManifest(pluginContributions, { source, text }),
      ),
      pluginContributions,
    },
  );
  return {
    system: JSON.stringify(
      transport.requests[0]?.messages.find((message) => message.role === 'system') ?? {},
    ),
    fetched: JSON.stringify(transport.requests[1]?.messages ?? []),
  };
}

describe('桌面宿主组合根：专家包装到模型面前', () => {
  it('清单点名的成员，模型问一次 subagent_experts 就拿得到；主 agent 与草稿都不在里面', async () => {
    const outcome = await runWithExpertPackage();

    // 成员是被派得动的那一批（第 4 步：`memberAgents[]` → subagent）。
    expect(outcome.fetched).toContain('pkg-analyst');
    // 主 agent 是被召唤的那一位，不是被派出去的：它不该出现在子代理的专家清单里。
    expect(outcome.fetched).not.toContain('pkg-lead');
    // **目录里有不算数**：清单一处都没点到它。
    expect(outcome.fetched).not.toContain('pkg-draft');
  });

  /**
   * **两份目录都不在每轮必发的那段文本里。**
   *
   * 这一条是上面那条的另一半：上面证明"要得到"，这一条证明"不白发"。两条一起才
   * 说得出这一刀干了什么——名单没有消失，只是从"每轮都发"变成"要了才发"。
   */
  it('专家名单不在系统提示词里', async () => {
    const outcome = await runWithExpertPackage();

    expect(outcome.system).not.toContain('pkg-analyst');
  });

  it('没召唤时，自带技能一条都不进技能清单——模型问了也拿不到', async () => {
    const outcome = await runWithExpertPackage();

    expect(outcome.system).not.toContain('product-playbook');
    expect(outcome.fetched).not.toContain('product-playbook');
  });

  it('技能行为入口缺席时静态兼容迁移仍保留专家包，只停用技能能力', async () => {
    const outcome = await runWithExpertPackage(false, false);

    expect(outcome.fetched).toContain('pkg-analyst');
    expect(outcome.fetched).not.toContain('product-playbook');
  });

  it('召唤后，自带技能由 Skill 插件通过通用运行贡献接进同一份清单与正文来源', async () => {
    const outcome = await runWithExpertPackage(true);

    expect(outcome.fetched).toContain(`${PLUGIN_ID}/product-playbook`);
    expect(outcome.fetched).not.toContain('undeclared-extra');
  });
});
