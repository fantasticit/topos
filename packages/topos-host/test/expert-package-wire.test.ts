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
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';

import { openWorkspace, provisionModel, withHost } from './support.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

const PLUGIN_ID = 'strategy-team';

function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'recording',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

function agentFile(name: string, body: string): string {
  return ['---', `name: ${name}`, `description: ${name} 干这个`, '---', '', body, ''].join('\n');
}

/**
 * 在 `<home>/plugins/<id>/` 下种一个**专家包**：内核清单 + `expert.json` +
 * 一个 `agents` 目录 + 一个 `skills` 目录。
 *
 * `agents/` 里刻意多躺一份**清单没点名**的草稿，`skills/` 里刻意多躺一个
 * **清单没声明**的技能目录——两处都是实物里真有的形态。
 */
function plantExpertPackage(home: string): void {
  const root = path.join(home, 'plugins', PLUGIN_ID);
  mkdirSync(path.join(root, 'agents'), { recursive: true });
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: PLUGIN_ID,
      version: '1.0.0',
      toposKernel: { entry: 'index.mjs', registers: { experts: ['pkg-analyst'] } },
    }),
  );
  // 一个纯数据的专家包也得有入口（内核清单要求），而它什么都不注册：
  // 专家与技能全从 `expert.json` 来。
  writeFileSync(path.join(root, 'index.mjs'), 'export function activate() {}\n');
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
  readonly dormant: Record<string, unknown>;
}

async function runWithExpertPackage(): Promise<Outcome> {
  const transport = recordingTransport();
  let dormant: Record<string, unknown> = {};
  await withHost(
    async (host: ToposHost) => {
      await provisionModel(host);
      await openWorkspace(host);
      await host.createSession('s-pkg', 'w1');
      await host.submit('s-pkg', '干点活', 'workspace-write');
      await new Promise<void>((resolve) => {
        const stop = host.onEnvelope((envelope) => {
          if (envelope.type === 'status' && envelope.phase === 'idle') {
            stop();
            resolve();
          }
        });
      });
      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'skill.dormant',
      });
      const value = (reply as { result?: unknown }).result;
      dormant =
        typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
    },
    {
      transport,
      seed: plantExpertPackage,
      pluginTrust: vi.fn(async (): Promise<boolean> => true),
    },
  );
  return {
    system: JSON.stringify(
      transport.requests[0]?.messages.find((message) => message.role === 'system') ?? {},
    ),
    dormant,
  };
}

describe('桌面宿主组合根：专家包装到模型面前', () => {
  it('清单点名的成员进得了模型的专家清单，主 agent 与草稿都不在里面', async () => {
    const outcome = await runWithExpertPackage();

    // 成员是被派得动的那一批（第 4 步：`memberAgents[]` → subagent）。
    expect(outcome.system).toContain('pkg-analyst');
    // 主 agent 是被召唤的那一位，不是被派出去的：它不该出现在子代理的专家清单里。
    expect(outcome.system).not.toContain('pkg-lead');
    // **目录里有不算数**：清单一处都没点到它。
    expect(outcome.system).not.toContain('pkg-draft');
  });

  it('没召唤时，自带技能一条都不进技能清单——那份清单整份进 system.prompt 事件', async () => {
    const outcome = await runWithExpertPackage();

    expect(outcome.system).not.toContain('product-playbook');
  });

  it('技能页那句话拿得到数字，名字带着「谁带来的」这个前缀', async () => {
    const outcome = await runWithExpertPackage();

    expect(outcome.dormant.count).toBe(1);
    expect(outcome.dormant.names).toEqual([`${PLUGIN_ID}/product-playbook`]);
    // 清单没声明的那个技能目录**不算数**，与草稿那条同一个判据。
    expect(outcome.dormant.names).not.toContain(`${PLUGIN_ID}/undeclared-extra`);
  });
});
