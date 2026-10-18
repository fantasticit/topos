/**
 * **在界面上停用一个能力块，下一次运行真的不装它。**
 *
 * 这条是 Wire：`resolvePluginEnablement` 自己那几条用例只证明解析对，证明不了
 * `run-wiring.ts` 去读了盘上那份偏好。判据因此落在**传输层收到的请求**上
 * ——那是模型真正看见的那一份（`agent.tools` 不作数，core 那边修过一个两者不一致的缺陷）。
 *
 * 同时钉住裁决一：**停用是下次运行生效**。这一轮的工具表在 `createAgent` 那一刻
 * 就定死了，中途热插会让「模型可见即已记录」当场断掉（与 `teamAdmin.select` 同源）。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { TEAM_ADMIN_CONFIG_KEY, TEAM_CONFIG_KEY } from '@topos/plugin-team';
import { WORKFLOW_FILE_NAME, workflowRootOf } from '@topos/plugin-workflow/node';

import { writeDisabledCapabilities } from '@/capability-state.js';
import type { ToposHost } from '@/host.js';

import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';
import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(
    new Set([
      '@topos/plugin-artifact',
      '@topos/plugin-automation',
      '@topos/plugin-context',
      '@topos/plugin-external-agent',
      '@topos/plugin-memory',
      '@topos/plugin-skill',
      '@topos/plugin-subagent',
      '@topos/plugin-team',
      '@topos/plugin-work',
      '@topos/plugin-workflow',
    ]),
  );
});

afterAll(async () => {
  await plugins?.dispose();
});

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

function workflowListTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'workflow-list',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      const index = requests.length;
      requests.push(request);
      yield { type: 'message_start', messageId: `m${String(index)}` };
      if (index === 0) {
        yield { type: 'tool_call_start', callId: 'workflow-list-call', name: 'workflow_list' };
        yield {
          type: 'tool_call_input_delta',
          callId: 'workflow-list-call',
          partialJson: '{}',
        };
        yield { type: 'tool_call_end', callId: 'workflow-list-call' };
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        yield { type: 'text_delta', text: '做完了' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

async function runWithTransport(
  transport: ModelTransport,
  before?: (host: ToposHost) => Promise<void>,
  env: Readonly<Record<string, string>> = {},
): Promise<void> {
  await withHost(
    async (host) => {
      await provisionModel(host);
      await openWorkspace(host);
      await host.createSession('s-cap', 'w1');
      await before?.(host);
      await host.submit('s-cap', '干点活', 'workspace-write');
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
      env,
      pluginCatalog: plugins.host.catalog,
      pluginContributions: plugins.host.registry,
    },
  );
}

/** 起一次真运行，把**模型真正收到的那一份请求**交出来。`before` 在提交之前跑。 */
async function requestSeenByModel(
  before?: (host: ToposHost) => Promise<void>,
  env: Readonly<Record<string, string>> = {},
): Promise<TransportRequest | undefined> {
  const transport = recordingTransport();
  await runWithTransport(transport, before, env);
  return transport.requests[0];
}

/**
 * 第一步加载给定的几组延迟能力（`openspec/changes/topos-deferred-capabilities`），交出加载之后的
 * 那一份请求：组内工具已在表上，节正文在加载结果里（`messages` 中的工具结果）。
 */
async function requestAfterLoading(
  names: readonly string[],
  before?: (host: ToposHost) => Promise<void>,
): Promise<TransportRequest | undefined> {
  const requests: TransportRequest[] = [];
  await runWithTransport(
    {
      id: 'loading',
      async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
        requests.push(request);
        yield { type: 'message_start', messageId: `m${String(requests.length)}` };
        if (requests.length === 1) {
          yield { type: 'tool_call_start', callId: 'load', name: 'load_capability' };
          yield {
            type: 'tool_call_input_delta',
            callId: 'load',
            partialJson: JSON.stringify({ names }),
          };
          yield { type: 'tool_call_end', callId: 'load' };
          yield { type: 'stop', reason: 'tool_use' };
        } else {
          yield { type: 'text_delta', text: '好' };
          yield { type: 'stop', reason: 'end_turn' };
        }
        yield { type: 'usage', usage: USAGE };
      },
    },
    before,
  );
  return requests.at(-1);
}

/** 那一份请求里的工具名。 */
async function toolsSeenByModel(
  before?: (host: ToposHost) => Promise<void>,
  env: Readonly<Record<string, string>> = {},
): Promise<readonly string[]> {
  return ((await requestSeenByModel(before, env))?.tools ?? []).map((tool) => tool.name);
}

/** 用真实 Host 组合根跑一次空插件目录，排除任何静态回退。 */
async function requestSeenWithoutPluginCatalog(): Promise<TransportRequest | undefined> {
  const transport = recordingTransport();
  await withHost(
    async (host) => {
      await provisionModel(host);
      await openWorkspace(host);
      await host.createSession('s-no-plugins', 'w1');
      await host.submit('s-no-plugins', '干点活', 'workspace-write');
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
      pluginCatalog: [],
      pluginContributions: createPluginContributionRegistry(),
    },
  );
  return transport.requests[0];
}

/**
 * 那一份请求里的**系统消息正文**。
 *
 * 提示词那一半只有在这里才看得见：`agent.tools` 与节清单都答不了"模型到底被告知了
 * 什么"，而 core 那边修过一次两者不一致的缺陷。
 */
async function systemSeenByModel(before?: (host: ToposHost) => Promise<void>): Promise<string> {
  const request = await requestSeenByModel(before);
  const system = request?.messages.find((one) => one.role === 'system');
  return system === undefined ? '' : JSON.stringify(system);
}

describe('盘上那份能力块偏好真的进装配', () => {
  it('External Agent owner 的工具与提示词只随真实 catalog 启停', async () => {
    // 这一组是延迟加载的：工具与那一节正文都在加载之后才到模型面前。
    const active = await requestAfterLoading(['external-agent']);
    const activeMessages = JSON.stringify(active?.messages ?? []);
    const promptToolNames = [
      'external_agent_list',
      'external_agent_dispatch',
      'external_agent_cancel',
    ];

    expect((active?.tools ?? []).map((tool) => tool.name)).toContain('external_agent_list');
    for (const name of promptToolNames) {
      expect(activeMessages).toContain(name);
    }

    const disabled = await requestAfterLoading(['external-agent'], async (host) => {
      await writeDisabledCapabilities(host.process.docs, new Set(['external-agent']));
    });
    const disabledMessages = JSON.stringify(disabled?.messages ?? []);

    expect((disabled?.tools ?? []).map((tool) => tool.name)).not.toContain('external_agent_list');
    for (const name of promptToolNames) {
      expect(disabledMessages).not.toContain(name);
    }
  });

  it('External Agent catalog 缺席时 Host 不静态回填 owner 工具或提示词', async () => {
    const request = await requestSeenWithoutPluginCatalog();
    const messages = JSON.stringify(request?.messages ?? []);

    expect(request).toBeDefined();
    expect((request?.tools ?? []).map((tool) => tool.name)).not.toContain('external_agent_list');
    for (const name of [
      'external_agent_list',
      'external_agent_dispatch',
      'external_agent_cancel',
    ]) {
      expect(messages).not.toContain(name);
    }
  });

  it('Context owner 启用时把回读工具交给真实 Host 运行', async () => {
    expect(await toolsSeenByModel()).toContain('blob_read');
  });

  it('Context owner 缺席时 Host 没有静态回退复活回读工具', async () => {
    const request = await requestSeenWithoutPluginCatalog();
    expect((request?.tools ?? []).map((tool) => tool.name)).not.toContain('blob_read');
  });

  it('Workflow owner 从工作区物化 source，workflow_list 结果进入模型历史', async () => {
    const transport = workflowListTransport();
    await runWithTransport(transport, async (host) => {
      const workspace = await host.workspaceOf('w1');
      const root = path.join(workflowRootOf(workspace.scope.dir), 'release-check');
      await mkdir(root, { recursive: true });
      await writeFile(
        path.join(root, WORKFLOW_FILE_NAME),
        '---\ndescription: 发布前检查\nwhenToUse: 准备发布时\n---\n\n## 构建\n',
        'utf8',
      );
    });

    expect(JSON.stringify(transport.requests[1]?.messages ?? [])).toContain('release-check');
  });

  it('环境关闭 Workflow 时工具与提示词同时消失', async () => {
    const request = await requestSeenByModel(undefined, { TOPOS_WORKFLOW: '0' });

    expect((request?.tools ?? []).map((tool) => tool.name)).not.toContain('workflow_list');
    expect(JSON.stringify(request?.messages ?? [])).not.toContain('workflow_list');
  });

  it('盘上停用 Workflow 时工具与提示词同时消失', async () => {
    const request = await requestSeenByModel(async (host) => {
      await writeDisabledCapabilities(host.process.docs, new Set(['workflow']));
    });

    expect((request?.tools ?? []).map((tool) => tool.name)).not.toContain('workflow_list');
    expect(JSON.stringify(request?.messages ?? [])).not.toContain('workflow_list');
  });

  it('停用子代理之后，下一次运行的工具表里没有 subagent_start', async () => {
    const names = await toolsSeenByModel(async (host) => {
      await writeDisabledCapabilities(host.process.docs, new Set(['subagent']));
    });

    expect(names).not.toContain('subagent_start');
    // 只关掉它自己：工作项与记忆一个都不许跟着走。
    expect(names).toContain('work_create');
    expect(names).toContain('memory_write');
  });

  /**
   * **这条从前还顺手召唤了一个专家团，那一行删掉了。**
   *
   * 「关掉 `team` + 会话里带着一个团」这个组合此后当场抛（`SUMMON_NEEDS_CAPABILITY`，
   * 判据在 `summon-capability.test.ts`）：它是用户实测报上来的那个缺陷——主理人正文
   * 照样进提示词、派活工具一个没有，模型只能在正文里道歉，而整条路上没有一处响。
   * 留着那一行等于把那个缺陷钉成合约（本仓的 `approval.test.ts` 为「同意无效」
   * 干过一次同样的事）。
   *
   * 本条的主张与那次召唤无关，去掉之后一字未减：**这一块关掉就连管理面也不装**。
   */
  it('停用团队之后，连团队管理面都不装——第一个团队也召集不了', async () => {
    const request = await requestSeenByModel(async (host) => {
      await writeDisabledCapabilities(host.process.docs, new Set(['team']));
    });
    const names = (request?.tools ?? []).map((tool) => tool.name);

    expect(names).not.toContain('team_start');
    expect(names).not.toContain('blackboard_write');
    expect(names).toContain('work_create');
    expect(JSON.stringify(request?.messages ?? [])).not.toContain('blackboard_write');
  });

  it('停用 Team owner 后残留配置口袋不能复活工具、agent 或提示词投影', async () => {
    let revoke = (): void => undefined;
    try {
      const request = await requestSeenByModel(async (host) => {
        await writeDisabledCapabilities(host.process.docs, new Set(['team']));
        const work = plugins.host.registry
          .activePlugins()
          .find((identity) => identity.id === '@topos/plugin-work');
        if (work === undefined) {
          throw new Error('缺少 Work fixture identity。');
        }
        revoke = plugins.host.registry.register(work, 'run', 'residual-team-config', {
          materialize: async () => ({
            extensions: {
              [TEAM_CONFIG_KEY]: {
                config: { name: '残留团队', charter: 'RESIDUAL_TEAM_CHARTER', members: [] },
                actor: { team: '残留团队', role: 'lead' },
              },
              [TEAM_ADMIN_CONFIG_KEY]: { teams: {}, select: () => undefined },
            },
          }),
        });
      });
      const names = (request?.tools ?? []).map((tool) => tool.name);

      expect(names).not.toContain('team_start');
      expect(names).not.toContain('blackboard_write');
      expect(JSON.stringify(request?.messages ?? [])).not.toContain('RESIDUAL_TEAM_CHARTER');
      expect(JSON.stringify(request?.messages ?? [])).not.toContain('blackboard_write');
    } finally {
      revoke();
    }
  });

  /** 工作项是钉死的上下文插件的必需依赖：旧偏好关不掉它，依赖它的几块也照旧（design §23.27）。 */
  it('旧偏好停用工作项不生效：工作项与依赖它的几块照旧', async () => {
    const names = await toolsSeenByModel(async (host) => {
      await writeDisabledCapabilities(host.process.docs, new Set(['work']));
    });

    expect(names).toContain('work_create');
    expect(names).toContain('subagent_start');
    expect(names).toContain('workflow_load');
    expect(names).toContain('memory_write');
    expect(names).toContain('Skill');
  });

  it('钉死的那几块盘上写了也停不掉——界面上本来就不给开关', async () => {
    const names = await toolsSeenByModel(async (host) => {
      await writeDisabledCapabilities(host.process.docs, new Set(['memory', 'artifact', 'skill']));
    });

    expect(names).toContain('memory_write');
    expect(names).toContain('artifact_publish');
    expect(names).toContain('Skill');
  });

  it('环境变量拨过的那一档压过盘上的偏好——部署方说了算', async () => {
    const names = await toolsSeenByModel(
      async (host) => {
        await writeDisabledCapabilities(host.process.docs, new Set(['subagent']));
      },
      { TOPOS_SUBAGENT: '1' },
    );

    expect(names).toContain('subagent_start');
  });
});

/**
 * **定时任务这一块的提示词节在桌面宿主上真的装上了，且跟着能力开关走。**
 *
 * 这一块的四件工具还没落地（tasks §5），于是"装上了没有"这个问题在工具表上问不
 * 出来，只能问模型真正收到的那份系统消息。
 *
 * 两个方向的失败形态与上面那一组一字不差，而这里少了工具那一侧的兜底：
 *
 *  - 目录进了 `HOST_PROMPT_DIRS`、标志没并进 `promptContext.flags` →
 *    `UNKNOWN_FLAG` 打死整份提示词，这一轮走不到 `idle`（本条会超时红）。
 *  - **标志恒假、或者判据没接到能力开关上 → 一个字都不报**：那一节永远不渲染，
 *    模型从不知道自己建得了定时任务，而这正是整份 change 要解决的第一个问题。
 *    `prompt-dirs.test.ts` 只证明"目录在、标志声明了"，证明不了这一条。
 *
 * 判据取 `automation_create` 那个工具名：它只出现在这一节里，而且它同时是"这一节
 * 真的进了系统提示词"与"这一节讲的确实是那四件工具"两件事的证据。
 */
describe('定时任务那一节跟着能力开关走', () => {
  it('缺省开：那四件工具的说明在加载之后送达，不常驻系统消息', async () => {
    // 这一组是延迟加载的：系统消息里只有一行索引，那一节正文随加载结果送达。
    expect(await systemSeenByModel()).not.toContain('automation_create');
    const loaded = await requestAfterLoading(['automation']);
    expect(JSON.stringify(loaded?.messages ?? [])).toContain('automation_create');
  });

  it('在界面上停用之后，那一节一个字都不在，且别的块照旧', async () => {
    const system = await systemSeenByModel(async (host) => {
      await writeDisabledCapabilities(host.process.docs, new Set(['automation']));
    });

    expect(system).not.toContain('automation_create');
    // 只关掉它自己：它的 `requires` 是空的，别的块一个都不许跟着走。
    expect(system).toContain('work_create');
  });
});
