import { describe, expect, it } from 'vitest';

import { projectModelsDev } from '@/project.js';
import { resolveModelFacts } from '@/resolve.js';
import { builtinSnapshot, parseSnapshot } from '@/snapshot.js';

const chat = (context: number, canonical?: string) => ({
  name: 'Sample',
  reasoning: false,
  tool_call: true,
  modalities: { input: ['text', 'image', 'pdf'], output: ['text'] },
  limit: { context, output: 4096 },
  ...(canonical === undefined ? {} : { canonical_model_id: canonical }),
});

const RAW = {
  owner: {
    api: 'https://api.owner.test/v1',
    models: { 'model-a': chat(1000000) },
  },
  reseller1: { models: { 'owner/model-a': chat(1048576, 'owner/model-a') } },
  reseller2: { models: { 'model-a': chat(1048576, 'owner/model-a') } },
  reseller3: {
    models: {
      'no-owner': chat(2048),
      vec: {
        type: 'embedding',
        modalities: { input: ['text'], output: ['text'] },
        limit: { context: 8191, output: 1536 },
      },
      painter: {
        type: 'image',
        modalities: { input: ['text'], output: ['image'] },
        limit: { context: 0, output: 0 },
      },
      'sized-painter': {
        type: 'image',
        modalities: { input: ['text'], output: ['image'] },
        limit: { context: 8192, output: 4096 },
      },
      thinker: {
        ...chat(100),
        reasoning: true,
        reasoning_options: [{ type: 'toggle' }, { type: 'effort', values: ['low', 'max'] }],
      },
    },
  },
  reseller4: { models: { 'no-owner': chat(1024) } },
};

describe('projectModelsDev', () => {
  const snapshot = projectModelsDev(RAW, '2026-10-30', { keep: ['reseller3'] });

  it('跨提供商取值不一致时回到原厂，而不是众数', () => {
    expect(resolveModelFacts(snapshot, { remoteId: 'model-a' }).contextWindow).toBe(1000000);
  });

  it('没有原厂记录时取最小值', () => {
    expect(snapshot.shared['no-owner']).toMatchObject({ c: 1024 });
  });

  it('丢弃 core 没有的模态', () => {
    expect(snapshot.providers.owner?.models['model-a']?.i).toEqual(['text', 'image']);
  });

  it('嵌入模型的 limit.output 是向量维度', () => {
    const record = snapshot.providers.reseller3?.models.vec;
    expect(record).toMatchObject({ k: 'embedding', e: 1536, c: 8191 });
    expect(record?.m).toBeUndefined();
  });

  it('上限为 0 视为未知', () => {
    const record = snapshot.providers.reseller3?.models.painter;
    expect(record?.c).toBeUndefined();
    expect(record?.m).toBeUndefined();
  });

  it('图像模型上的容量是占位值，不收', () => {
    const record = snapshot.providers.reseller3?.models['sized-painter'];
    expect(record?.c).toBeUndefined();
    expect(record?.m).toBeUndefined();
  });

  it('思考选项完整保留', () => {
    expect(snapshot.providers.reseller3?.models.thinker?.r).toEqual({
      l: ['low', 'max'],
      g: true,
    });
  });

  it('不在保留集里的提供商不进快照，地址进 hosts', () => {
    expect(snapshot.providers.reseller1).toBeUndefined();
    expect(snapshot.providers.owner?.hosts).toEqual(['api.owner.test']);
  });

  it('投影结果能通过自己的结构校验', () => {
    expect(parseSnapshot(JSON.parse(JSON.stringify(snapshot))).version).toBe('2026-10-30');
  });

  it('不是 models.dev 形状的输入被拒绝', () => {
    expect(() => projectModelsDev({ error: 'nope' }, '2026-10-30')).toThrow(TypeError);
    expect(() => projectModelsDev([], '2026-10-30')).toThrow(TypeError);
  });
});

describe('parseSnapshot', () => {
  it.each([
    [null],
    [{ schema: 2 }],
    [{ schema: 1, version: 'x', providers: {} }],
    [{ schema: 1, version: 'x', providers: { a: {} }, shared: {} }],
  ])('拒绝坏结构 %#', (raw) => {
    expect(() => parseSnapshot(raw)).toThrow(TypeError);
  });
});

describe('内置快照', () => {
  it('随包可读，且认得常见提供商', () => {
    const snapshot = builtinSnapshot();
    expect(Object.keys(snapshot.providers)).toEqual(
      expect.arrayContaining(['openai', 'deepseek', 'zhipuai']),
    );
    const facts = resolveModelFacts(snapshot, {
      remoteId: 'deepseek-v4-pro',
      providerId: 'deepseek',
    });
    expect(facts.sources.contextWindow).toBe('catalog');
  });
});
