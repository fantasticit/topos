import { describe, expect, it } from 'vitest';
import type { SessionReplay } from '@topos/core/observability';
import { trajectoryOf } from '@/model/trajectory-model.js';

const replay: SessionReplay = {
  events: 8,
  runs: [
    {
      runId: 'run-1',
      status: 'ok',
      turns: 1,
      steps: 1,
      durationMs: 1_240,
      startedAt: 100,
      endedAt: 1_340,
      warnings: [],
      entries: [
        { kind: 'user', seq: 1, text: '制作一份分析报告', attachments: 1, at: 100 },
        {
          kind: 'assistant',
          seq: 2,
          text: '我会先读取资料。',
          toolCalls: [
            {
              callId: 'call-1',
              name: 'read',
              seq: 2,
              input: { path: 'brief.md' },
              outcome: 'ok',
              outputChars: 420,
              resultSeq: 3,
            },
          ],
        },
      ],
    },
  ],
};

describe('轨迹投影', () => {
  it('把一次回放投影为输入、模型与工具三条泳道，并保留稳定来源键', () => {
    const model = trajectoryOf(replay);

    expect(model.records.map((record) => record.lane)).toEqual(['input', 'model', 'tool']);
    expect(model.records.map((record) => record.id)).toEqual([
      'run-1:entry:1',
      'run-1:entry:2',
      'run-1:tool:call-1',
    ]);
    expect(model.runs[0]?.recordIds).toEqual(model.records.map((record) => record.id));
  });

  it('只有运行总时长是已记录事实，不给工具调用虚构零毫秒', () => {
    const model = trajectoryOf(replay);
    const tool = model.records.find((record) => record.lane === 'tool');

    expect(model.runs[0]?.durationMs).toBe(1_240);
    expect(tool?.durationMs).toBeUndefined();
    expect(tool?.startedAt).toBeUndefined();
  });

  it('暴露工具参数与结果摘要，但不捏造日志中不存在的结果正文', () => {
    const tool = trajectoryOf(replay).records.find((record) => record.lane === 'tool');

    expect(tool?.detail).toMatchObject({
      input: { path: 'brief.md' },
      outcome: 'ok',
      outputChars: 420,
    });
    expect(tool?.detail).not.toHaveProperty('output');
  });
});
