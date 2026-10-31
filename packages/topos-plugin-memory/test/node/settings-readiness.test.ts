import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeAgentFixture, type AgentFixture } from '@topos/core/testing';
import { memoryControl } from '@/node/control.js';

let fixture: AgentFixture | undefined;
afterEach(async () => {
  vi.restoreAllMocks();
  await fixture?.cleanup();
});

describe('候选整理启用条件', () => {
  it('开启写入成功即返回成功，不因后续读取故障误报失败', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const context = {
      home: fixture.runtime.home,
      runtime: fixture.runtime,
      userId: fixture.workspace.scope.userId,
      models: { require: async () => undefined, isBound: async () => true },
      capabilities: { isEnabled: async () => true, isAvailable: async () => true },
    };
    const read = vi.spyOn(fixture.runtime.docs, 'read').mockRejectedValue(new Error('读取故障'));
    await expect(
      memoryControl.handle(context, 'memory.settings.update', { proposalFormation: true }),
    ).resolves.toEqual({ proposalFormation: true, proposalFormationBlockedReason: null });
    read.mockRestore();
    await expect(memoryControl.handle(context, 'memory.settings.get', {})).resolves.toMatchObject({
      proposalFormation: true,
    });
  });
  it('未绑定整理模型时拒绝开启且不改变持久设置，关闭仍然允许', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const context = {
      home: fixture.runtime.home,
      runtime: fixture.runtime,
      userId: fixture.workspace.scope.userId,
    };
    await expect(
      memoryControl.handle(context, 'memory.settings.update', { proposalFormation: true }),
    ).rejects.toMatchObject({ code: 'MEMORY_ORGANIZER_UNAVAILABLE' });
    await expect(memoryControl.handle(context, 'memory.settings.get', {})).resolves.toMatchObject({
      proposalFormation: false,
      proposalFormationBlockedReason: expect.any(String),
    });
    await expect(
      memoryControl.handle(context, 'memory.settings.update', { proposalFormation: false }),
    ).resolves.toMatchObject({ proposalFormation: false });
  });
  it('只有兼容绑定与后台能力都具备才能启用，解绑后报告缺口且允许关闭', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    let bound = true;
    let enabled = false;
    const context = {
      home: fixture.runtime.home,
      runtime: fixture.runtime,
      userId: fixture.workspace.scope.userId,
      models: { require: async () => undefined, isBound: async () => bound },
      capabilities: { isEnabled: async () => enabled, isAvailable: async () => enabled },
    };
    await expect(
      memoryControl.handle(context, 'memory.settings.update', { proposalFormation: true }),
    ).rejects.toMatchObject({ code: 'MEMORY_ORGANIZER_UNAVAILABLE' });
    enabled = true;
    await expect(
      memoryControl.handle(context, 'memory.settings.update', { proposalFormation: true }),
    ).resolves.toEqual({ proposalFormation: true, proposalFormationBlockedReason: null });
    bound = false;
    await expect(memoryControl.handle(context, 'memory.settings.get', {})).resolves.toMatchObject({
      proposalFormation: true,
      proposalFormationBlockedReason: expect.any(String),
    });
    await expect(
      memoryControl.handle(context, 'memory.settings.update', { proposalFormation: false }),
    ).resolves.toMatchObject({ proposalFormation: false });
  });
});
