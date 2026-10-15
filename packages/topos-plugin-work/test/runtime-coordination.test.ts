import { afterEach, describe, expect, it } from 'vitest';

import {
  WORK_CONFIG_KEY,
  WORK_EXECUTOR_SLOT,
  workConfigOf,
  workRunContribution,
  type WorkAssigneeContribution,
} from '@/index.js';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture.js';

let fixture: AgentFixture | undefined;
let close: (() => Promise<void> | void) | undefined;

afterEach(async () => {
  await close?.();
  await fixture?.cleanup();
  close = undefined;
  fixture = undefined;
});

describe('Work 运行附件聚合执行槽协调贡献', () => {
  it('只由 Work owner 把 assignee 与 gate 写进最终配置', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const branch: WorkAssigneeContribution = {
      name: 'member',
      description: '团队成员',
      parse: () => ({
        kind: 'extension',
        extKind: 'topos.team.member',
        params: { member: '撰稿' },
      }),
    };
    const gate = () => ({ code: 'DENIED', message: '拒绝' });
    const provider = {
      create: () => ({
        executors: { 'topos.team.member': { start() {} } },
        coordination: { assignees: [branch], gate },
        dispose() {},
      }),
    };
    const contribution = workRunContribution();
    const materialized = await contribution.materialize({
      workspace: fixture.workspace,
      experts: fixture.workspace.experts,
      expertPackages: [],
      model: {},
      policy: {},
    });
    const attachment = await contribution.attach?.({
      run: fixture.run,
      config: { extensions: materialized.extensions },
      environment: {},
      input: async () => ({ outcome: 'cancelled' }),
      events: () => undefined,
      extensionSlots: {
        consumers: (id) =>
          id === WORK_EXECUTOR_SLOT
            ? [
                {
                  owner: { id: '@fixture/team', version: '0.0.1', generation: 1 },
                  value: () => provider,
                  release() {},
                },
              ]
            : [],
      },
    });
    if (attachment === undefined) {
      throw new Error('Work 运行附件没有创建');
    }
    close = attachment.close;

    const work = workConfigOf(attachment.config);
    expect(work?.assignees?.map((one) => one.name)).toEqual(['member']);
    expect(work?.assignees?.[0]?.parse({})).toMatchObject({
      kind: 'extension',
      extKind: 'topos.team.member',
    });
    expect(work?.gate?.({ kind: 'create', item: {} as never }, [])).toEqual({
      code: 'DENIED',
      message: '拒绝',
    });
    expect(materialized.extensions?.[WORK_CONFIG_KEY]).not.toHaveProperty('assignees');
  });

  it('没有 provider 协调贡献时不写空 assignees 或 gate', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const contribution = workRunContribution();
    const materialized = await contribution.materialize({
      workspace: fixture.workspace,
      experts: fixture.workspace.experts,
      expertPackages: [],
      model: {},
      policy: {},
    });
    const attachment = await contribution.attach?.({
      run: fixture.run,
      config: {
        extensions: {
          ...materialized.extensions,
          [WORK_CONFIG_KEY]: {
            ...(materialized.extensions?.[WORK_CONFIG_KEY] as object),
            assignees: [{ name: 'legacy', description: '旧桥', parse: () => null }],
            gate: () => ({ code: 'LEGACY', message: '旧桥' }),
          },
        },
      },
      environment: {},
      input: async () => ({ outcome: 'cancelled' }),
      events: () => undefined,
      extensionSlots: { consumers: () => [] },
    });
    if (attachment === undefined) {
      throw new Error('Work 运行附件没有创建');
    }
    close = attachment.close;

    const work = workConfigOf(attachment.config);
    expect(work).not.toHaveProperty('assignees');
    expect(work).not.toHaveProperty('gate');
  });
});
