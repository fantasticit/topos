import { afterEach, describe, expect, it } from 'vitest';
import { makeAgentFixture, type AgentFixture } from '@topos/core/testing';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { handleAgentControl } from '@/node/agent-control.js';
import { handleDefinitionReferenceControl } from '@/node/definition-reference-control.js';

let fixture: AgentFixture;
afterEach(async () => fixture?.cleanup());

async function setup() {
  fixture = await makeAgentFixture({ attempts: [] });
  const context: PluginControlContext = {
    home: fixture.home,
    userId: fixture.workspace.userId,
    workspaceId: fixture.workspace.workspaceId,
    workspace: {
      contextOf: async () => fixture.workspace,
    } as unknown as PluginControlContext['workspace'],
  };
  await handleAgentControl(context, 'team.agents.save', {
    profile: {
      id: 'review',
      expert: 'review',
      displayName: '审阅',
      description: '核对',
      instructions: '逐项核对',
      tools: ['Read'],
      runtime: { kind: 'topos' },
    },
  });
  const call = (method: string, params: Record<string, unknown> = {}) =>
    handleDefinitionReferenceControl(context, `team.references.${method}`, {
      definitionId: 'review',
      ...params,
    });
  return { call, context };
}

const reference = {
  providerId: '@topos/plugin-skill',
  sourceId: 'offline',
  entryId: 'entry',
  version: null,
  digest: 'a'.repeat(64),
  scope: 'user',
  displayName: '核对指引',
};

describe('定义引用公开操作', () => {
  it('持久化、重复提交和普通档案保存不丢引用，撤销不删除定义', async () => {
    const { call, context } = await setup();
    const added = (await call('add', { expectedRevision: 0, reference })) as {
      document: { references: { referenceId: string }[] };
    };
    expect(await call('add', { expectedRevision: 0, reference })).toMatchObject({ changed: false });
    const saved = (await handleAgentControl(context, 'team.agents.list', {})) as {
      profiles: unknown[];
    };
    await handleAgentControl(context, 'team.agents.save', { profile: saved.profiles[0] });
    expect(await call('read')).toMatchObject({
      revision: 1,
      references: [{ digest: reference.digest }],
    });
    const referenceId = added.document.references[0]!.referenceId;
    expect(await call('remove', { expectedRevision: 1, referenceId })).toMatchObject({
      changed: true,
      document: { revision: 2, references: [] },
    });
  });

  it('来源身份由记录提供并与签发调用方一致，不依赖固定来源包', async () => {
    const { call, context } = await setup();
    const providerId = '@fixture/reference-source';
    const peerContext = {
      ...context,
      peerCaller: { id: providerId, version: '0.0.1', generation: 1 },
    };
    const invoke = (referenceValue: unknown) =>
      handleDefinitionReferenceControl(peerContext, 'team.references.add', {
        definitionId: 'review',
        expectedRevision: 0,
        reference: referenceValue,
      });
    await expect(
      invoke({ ...reference, providerId: '@fixture/another-source' }),
    ).rejects.toMatchObject({ code: 'REFERENCE_SOURCE_MISMATCH' });
    expect(await call('read')).toMatchObject({ revision: 0, references: [] });
    await invoke({ ...reference, providerId });
    expect(await call('read')).toMatchObject({ revision: 1, references: [{ providerId }] });
  });

  it('拒绝不匹配摘要或超限的快照，不落入定义记录', async () => {
    const { call } = await setup();
    for (const snapshot of [
      { digest: 'b'.repeat(64), body: 'fixed' },
      { digest: reference.digest, body: 'x'.repeat(1_048_577) },
    ]) {
      await expect(
        call('add', { expectedRevision: 0, reference: { ...reference, snapshot } }),
      ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    }
    expect(await call('read')).toMatchObject({ revision: 0, references: [] });
  });

  it('并发修改只允许一个 revision 提交，跨工作区及缺目标被拒绝', async () => {
    const { call } = await setup();
    const results = await Promise.allSettled([
      call('add', { expectedRevision: 0, reference }),
      call('add', { expectedRevision: 0, reference: { ...reference, entryId: 'other' } }),
    ]);
    expect(results.filter((one) => one.status === 'fulfilled')).toHaveLength(1);
    await expect(
      call('add', {
        expectedRevision: 1,
        reference: { ...reference, scope: 'workspace', sourceWorkspaceId: 'other' },
      }),
    ).rejects.toThrow();
    await expect(call('read', { definitionId: '../outside' })).rejects.toThrow();
    await expect(call('read', { definitionId: 'absent' })).rejects.toThrow();
  });

  it('取消不写入，删除重建不继承引用', async () => {
    const { call, context } = await setup();
    const controller = new AbortController();
    controller.abort();
    await expect(
      handleDefinitionReferenceControl(
        { ...context, signal: controller.signal },
        'team.references.add',
        {
          definitionId: 'review',
          expectedRevision: 0,
          reference,
        },
      ),
    ).rejects.toThrow();
    expect(await call('read')).toMatchObject({ references: [] });
    await call('add', { expectedRevision: 0, reference });
    const saved = (await handleAgentControl(context, 'team.agents.list', {})) as {
      profiles: unknown[];
    };
    await handleAgentControl(context, 'team.agents.remove', { id: 'review' });
    await expect(call('read')).rejects.toThrow();
    await handleAgentControl(context, 'team.agents.save', { profile: saved.profiles[0] });
    expect(await call('read')).toMatchObject({ revision: 0, references: [] });
  });
  it('接收来源端的公开固定引用，不把协议版本当成内容版本', async () => {
    const { call } = await setup();
    await call('add', {
      expectedRevision: 0,
      reference: {
        version: 1,
        kind: 'skill',
        providerId: reference.providerId,
        sourceId: 'catalog',
        entryId: 'entry',
        digest: reference.digest,
        displayName: '指引',
        declaredVersion: 'release-a',
      },
    });
    expect(await call('read')).toMatchObject({
      references: [{ version: 'release-a', entryId: 'entry', scope: 'user' }],
    });
    expect(await call('targets')).toMatchObject({
      targets: [{ definitionId: 'review', revision: 1 }],
    });
  });
});
