import { describe, expect, it } from 'vitest';

import {
  EMPTY_MODEL_DOC,
  selectModelBinding,
  upsertModelChannel,
  upsertModelProfile,
  type ModelBindingSlot,
  type ModelChannel,
  type ModelProfileDoc,
} from '@topos/core';
import type { CatalogSnapshot } from '@topos/model-catalog';

import { chooseSlotModel } from '@/model-slot-selection.js';

const SLOT: ModelBindingSlot = {
  key: 'fixture.slot',
  label: 'fixture',
  requirements: {
    anyOf: [{ purpose: 'fixture-purpose', inputModalities: ['audio'], outputModalities: ['text'] }],
  },
};

const SNAPSHOT: CatalogSnapshot = {
  schema: 1,
  version: 'fixture',
  providers: {
    listed: {
      models: {
        talker: { k: 'chat', i: ['text'], o: ['text'] },
        listener: { k: 'transcription', i: ['audio'], o: ['text'] },
      },
    },
  },
  shared: {},
};

function channel(doc: ModelProfileDoc, id: string, extra: Partial<ModelChannel> = {}) {
  return upsertModelChannel(
    doc,
    {
      id,
      displayName: `来源 ${id}`,
      protocol: 'openai-compatible',
      baseUrl: `http://127.0.0.1/${id}`,
      auth: 'bearer',
      ...extra,
    },
    `key-${id}`,
  );
}

function profile(doc: ModelProfileDoc, id: string, channelId: string, fits: boolean) {
  const purpose = fits ? 'fixture-purpose' : 'chat';
  return upsertModelProfile(doc, {
    id,
    channelId,
    displayName: id,
    remoteModelId: `remote-${id}`,
    purpose,
    inputModalities: fits ? ['audio'] : ['text'],
    outputModalities: ['text'],
    defaults: { purpose },
    fillUsage: [],
  });
}

function select(doc: ModelProfileDoc, currentId: string | null = null) {
  return chooseSlotModel({ ...doc, currentId }, SLOT, [SLOT], SNAPSHOT);
}

describe('模型槽自动挑选', () => {
  it('当前默认模型所在来源满足要求时优先用它', () => {
    let doc = channel(channel(EMPTY_MODEL_DOC, 'a'), 'b');
    doc = profile(doc, 'a-fit', 'a', true);
    doc = profile(doc, 'b-chat', 'b', false);
    doc = profile(doc, 'b-fit', 'b', true);
    const choice = select(doc, 'b-chat');
    expect(choice?.sourceName).toBe('来源 b');
    expect(choice?.binding.profile.remoteModelId).toBe('remote-b-fit');
    expect(choice?.binding.apiKey).toBe('key-b');
  });

  it('当前来源不满足时取排在最前的满足要求的来源', () => {
    let doc = channel(channel(channel(EMPTY_MODEL_DOC, 'a'), 'b'), 'c');
    doc = profile(doc, 'a-chat', 'a', false);
    doc = profile(doc, 'c-fit', 'c', true);
    doc = profile(doc, 'b-fit', 'b', true);
    expect(select(doc, 'a-chat')?.sourceName).toBe('来源 b');
  });

  it('显式绑定优先于自动挑选', () => {
    let doc = channel(channel(EMPTY_MODEL_DOC, 'a'), 'b');
    doc = profile(doc, 'a-fit', 'a', true);
    doc = profile(doc, 'b-fit', 'b', true);
    doc = selectModelBinding(doc, SLOT.key, 'b-fit')!;
    expect(select(doc, 'a-fit')?.sourceName).toBe('来源 b');
  });

  it('没有档案时按资料库识别来源已知的远端模型', () => {
    const doc = channel(EMPTY_MODEL_DOC, 'a', { providerId: 'listed' });
    const choice = select(doc);
    expect(choice?.sourceName).toBe('来源 a');
    expect(choice?.binding.profile.remoteModelId).toBe('listener');
    expect(choice?.binding.profile.baseUrl).toBe('http://127.0.0.1/a');
  });

  it('资料库没有记录时按名称规则识别来源目录里的模型', () => {
    const doc = channel(EMPTY_MODEL_DOC, 'a', {
      provider: {
        kind: 'fixture',
        ownerId: 'fixture',
        baseUrl: 'http://127.0.0.1/a',
        catalog: [{ id: 'plain-chat' }, { id: 'fixture-transcribe-1' }],
      },
    });
    expect(select(doc)?.binding.profile.remoteModelId).toBe('fixture-transcribe-1');
  });

  it('缺凭据或本机客户端来源不参与；无人满足时为空', () => {
    let doc = upsertModelChannel(
      EMPTY_MODEL_DOC,
      {
        id: 'nokey',
        displayName: 'nokey',
        protocol: 'openai-compatible',
        baseUrl: 'http://127.0.0.1/nokey',
        auth: 'bearer',
        providerId: 'listed',
      },
      '',
    );
    doc = channel(doc, 'plain');
    doc = profile(doc, 'plain-chat', 'plain', false);
    expect(select(doc, 'plain-chat')).toBeUndefined();
  });
});
