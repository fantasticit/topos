import { describe, expect, it } from 'vitest';
import type { ReplayEntry, SessionReplay } from '@topos/core/observability';
import { trajectoryOf } from '@/model/trajectory-model.js';

const project = (entries: readonly ReplayEntry[]) =>
  trajectoryOf({
    events: entries.length,
    runs: [{ runId: 'r', status: 'ok', turns: 1, warnings: [], entries }],
  } as SessionReplay).records;

describe('轨迹公开内容', () => {
  it('普通调用保留参数与结果，摘要含实际结果，模型正文独立保留', () => {
    const records = project([
      {
        kind: 'assistant',
        seq: 1,
        text: '已读取',
        toolCalls: [
          {
            callId: 'c',
            name: 'Read',
            seq: 1,
            input: { path: 'notes.md' },
            outcome: 'ok',
            outputPreview: '已读取12行',
            outputChars: 12,
          },
        ],
      },
    ]);
    expect(records.map((record) => record.kind)).toEqual(['assistant', 'tool']);
    expect(records[0]?.detail['text']).toBe('已读取');
    expect(records[1]?.detail).toMatchObject({
      input: { path: 'notes.md' },
      outputPreview: '已读取12行',
    });
    expect(records[1]?.summary).toContain('已读取12行');
    expect(records[1]?.summary).toContain('notes.md');
    expect(records.every((record) => record.status === 'completed')).toBe(true);
  });
  it('公开结构化投影不要求只有 text 字段', () => {
    const [record] = project([
      {
        kind: 'other',
        seq: 1,
        eventType: 'extension',
        extensionPayload: { summary: '读取完成', count: 12 },
      },
    ]);
    expect(record?.detail['projectionState']).toBe('projected-extension');
    expect(record?.detail['text']).toContain('12');
    expect(record?.status).toBe('completed');
  });
  it('缺少展示投影不推断为隐私或记录损坏，不伪造正文', () => {
    const [record] = project([
      { kind: 'other', seq: 1, eventType: 'extension', extType: 'opaque' },
    ]);
    expect(record?.detail['projectionState']).toBe('unprojected-extension');
    expect(record?.status).toBe('completed');
    expect(record?.detail['extensionPayload']).toBeUndefined();
  });
  it('owner 已提供的展示描述保留摘要和文本', () => {
    const [record] = project([
      {
        kind: 'presented',
        owner: 'fixture',
        seq: 1,
        eventType: 'extension',
        display: {
          title: '完成',
          summary: '公开摘要',
          blocks: [{ kind: 'text', text: '公开结果' }],
        },
      },
    ]);
    expect(record?.summary).toBe('公开摘要');
    expect(record?.detail['text']).toBe('公开结果');
  });
});
