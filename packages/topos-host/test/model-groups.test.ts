import { describe, expect, it } from 'vitest';
import { EMPTY_MODEL_DOC, upsertModelChannel, upsertModelProfile, userDocKey } from '@topos/core';
import { modelDocs as memoryDocStore } from '@/../test/model-test-support.js';
import { pickModelGroup, acceptModelGroup, previewModelGroup } from '@/model-groups.js';
import { saveModelGroup, removeModelGroup } from '@/model-settings.js';

function fixture() {
  let doc = upsertModelChannel(
    EMPTY_MODEL_DOC,
    {
      id: 'source',
      displayName: '连接甲',
      protocol: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:9/v1',
      auth: 'none',
    },
    undefined,
  );
  for (const id of ['a', 'b']) {
    doc = upsertModelProfile(doc, {
      id,
      channelId: 'source',
      displayName: id,
      remoteModelId: id,
      purpose: 'chat',
      inputModalities: id === 'b' ? ['text', 'image'] : ['text'],
      outputModalities: ['text'],
      defaults: { purpose: 'chat' },
      fillUsage: [],
    });
  }
  return doc;
}

describe('模型组采用与恢复', () => {
  it('带图片的输入优先使用组内视觉成员，保留文本会话固定项', async () => {
    const docs = memoryDocStore();
    const group = await saveModelGroup(docs, 'u', 0, {
      name: '固定组',
      strategy: 'order',
      members: ['a', 'b'].map((profileId) => ({ profileId, enabled: true })),
    });
    const doc = fixture();
    const request = { groupId: group.id, workspaceId: 'w', sessionId: 's', inputId: 'one' };
    expect((await acceptModelGroup(docs, 'u', request, doc)).profile.id).toBe('a');
    expect(
      (await acceptModelGroup(docs, 'u', { ...request, inputId: 'image' }, doc, true)).profile.id,
    ).toBe('b');
    expect(
      (await acceptModelGroup(docs, 'u', { ...request, inputId: 'text' }, doc)).profile.id,
    ).toBe('a');
  });

  it('非法输入身份在采用前拒绝，不写入下次无法读取的恢复记录', async () => {
    const docs = memoryDocStore();
    const group = await saveModelGroup(docs, 'u', 0, {
      name: '组',
      strategy: 'order',
      members: [{ profileId: 'a', enabled: true }],
    });
    for (const inputId of ['', ' with-space ', '\ncontrol']) {
      await expect(
        acceptModelGroup(
          docs,
          'u',
          { groupId: group.id, workspaceId: 'w', sessionId: 's', inputId },
          fixture(),
        ),
      ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    }
    expect(await docs.read(userDocKey('u', 'model-group-state.json'))).toBeNull();
  });
  it('会话固定模式在编辑组或新输入后仍用原采用项，删除组拒绝新输入但保留重复输入', async () => {
    const docs = memoryDocStore();
    const group = await saveModelGroup(docs, 'u', 0, {
      name: '固定组',
      strategy: 'rotate',
      members: ['a', 'b'].map((profileId) => ({ profileId, enabled: true })),
    });
    const request = { groupId: group.id, workspaceId: 'w', sessionId: 's', inputId: 'one' };
    const first = await acceptModelGroup(docs, 'u', request, fixture());
    await saveModelGroup(docs, 'u', 1, { ...group, members: [{ profileId: 'b', enabled: true }] });
    expect(
      (await acceptModelGroup(docs, 'u', { ...request, inputId: 'two' }, fixture())).decisionId,
    ).toBe(first.decisionId);
    const other = await acceptModelGroup(docs, 'u', { ...request, sessionId: 'other' }, fixture());
    expect(other.profile.id).toBe('b');
    await removeModelGroup(docs, 'u', 2, group.id);
    expect(await acceptModelGroup(docs, 'u', request, fixture())).toEqual(first);
    await expect(
      acceptModelGroup(docs, 'u', { ...request, inputId: 'new' }, fixture()),
    ).rejects.toMatchObject({ code: 'MODEL_GROUP_MISSING' });
    await docs.write(userDocKey('u', 'model-group-state.json'), '{broken');
    await expect(acceptModelGroup(docs, 'u', request, fixture())).rejects.toMatchObject({
      code: 'MODEL_GROUP_STATE_DAMAGED',
    });
    expect(await docs.read(userDocKey('u', 'model-group-state.json'))).toBe('{broken');
  });
  it('加权采用按 3:1 平滑分配，不把隐藏当执行禁用', () => {
    const doc = fixture();
    const group = {
      id: 'g',
      name: '组甲',
      revision: 1,
      strategy: 'weighted' as const,
      reselection: 'input' as const,
      members: [
        { profileId: 'a', enabled: true, weight: 3 },
        { profileId: 'b', enabled: true, weight: 1 },
      ],
    };
    let scores: Record<string, number> = {};
    const sequence = [];
    for (let i = 0; i < 8; i += 1) {
      const next = pickModelGroup(group, doc, { scores });
      sequence.push(next.profileId);
      scores = next.scores;
    }
    expect(sequence).toEqual(['a', 'a', 'b', 'a', 'a', 'a', 'b', 'a']);
  });

  it('预览不推进，重复输入与重启恢复复用原决策，并发新输入依次轮转', async () => {
    const docs = memoryDocStore();
    const group = await saveModelGroup(docs, 'u', 0, {
      name: '组甲',
      strategy: 'rotate',
      reselection: 'input',
      members: [
        { profileId: 'a', enabled: true },
        { profileId: 'b', enabled: true },
      ],
    });
    const doc = fixture();
    expect((await previewModelGroup(docs, 'u', group.id, doc)).profileId).toBe('a');
    expect((await previewModelGroup(docs, 'u', group.id, doc)).profileId).toBe('a');
    const request = { groupId: group.id, workspaceId: 'w', sessionId: 's', inputId: 'i' };
    const first = await acceptModelGroup(docs, 'u', request, doc);
    expect(first.profile.id).toBe('a');
    expect(await acceptModelGroup(docs, 'u', request, doc)).toEqual(first);
    const restarted = { ...docs };
    expect(await acceptModelGroup(restarted, 'u', request, doc)).toEqual(first);
    const next = await Promise.all(
      ['j', 'k'].map((inputId) => acceptModelGroup(docs, 'u', { ...request, inputId }, doc)),
    );
    expect(next.map((one) => one.profile.id)).toEqual(['b', 'a']);
    expect((await previewModelGroup(docs, 'u', group.id, doc)).profileId).toBe('b');
  });

  it('取消不采用；所有成员缺失时不推进；不同用户不共享模式', async () => {
    const docs = memoryDocStore();
    const group = await saveModelGroup(docs, 'u', 0, {
      name: '组甲',
      strategy: 'order',
      members: [{ profileId: 'missing', enabled: true }],
    });
    expect(await previewModelGroup(docs, 'u', group.id, fixture())).toMatchObject({
      outcome: 'unavailable',
      trace: [{ profileId: 'missing', reason: 'missing' }],
    });
    await expect(
      acceptModelGroup(
        docs,
        'u',
        { groupId: group.id, workspaceId: 'w', sessionId: 's', inputId: 'i' },
        fixture(),
      ),
    ).rejects.toMatchObject({ code: 'MODEL_GROUP_UNAVAILABLE' });
    expect(await previewModelGroup(docs, 'other', group.id, fixture())).toMatchObject({
      outcome: 'missing',
    });
  });
});
