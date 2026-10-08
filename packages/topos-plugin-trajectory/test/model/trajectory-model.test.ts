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
          at: 120,
          durationMs: 300,
          text: '我会先读取资料。',
          toolCalls: [
            {
              callId: 'call-1',
              name: 'read',
              seq: 2,
              input: { path: 'brief.md' },
              outcome: 'ok',
              outputPreview: '已读取 brief.md',
              outputTruncated: false,
              outputChars: 420,
              resultSeq: 3,
              at: 420,
              durationMs: 180,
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

  it('把已记录的模型与工具时间事实带入轨迹，不给缺失字段虚构零毫秒', () => {
    const model = trajectoryOf(replay);
    const assistant = model.records.find((record) => record.lane === 'model');
    const tool = model.records.find((record) => record.lane === 'tool');

    expect(model.runs[0]?.durationMs).toBe(1_240);
    expect(assistant).toMatchObject({ startedAt: 120, durationMs: 300 });
    expect(tool).toMatchObject({ startedAt: 420, durationMs: 180 });
  });

  it('只有发生时刻的点事件保留瞬时语义，历史缺失仍保持未知', () => {
    const [instant, historical] = trajectoryOf({
      events: 2,
      runs: [
        {
          turns: 0,
          warnings: [],
          entries: [
            { kind: 'user', seq: 1, text: '新记录', attachments: 0, at: 500 },
            { kind: 'user', seq: 2, text: '历史记录', attachments: 0 },
          ],
        },
      ],
    }).records;

    expect(instant).toMatchObject({ startedAt: 500 });
    expect(instant).not.toHaveProperty('durationMs');
    expect(historical).not.toHaveProperty('startedAt');
    expect(historical).not.toHaveProperty('durationMs');
  });

  it('暴露工具参数与有界结果预览，并明确说明预览是否截断', () => {
    const tool = trajectoryOf(replay).records.find((record) => record.lane === 'tool');

    expect(tool?.detail).toMatchObject({
      input: { path: 'brief.md' },
      outcome: 'ok',
      outputPreview: '已读取 brief.md',
      outputTruncated: false,
      outputChars: 420,
    });
  });

  it('纯工具调用的助手消息列出工具名，并把实际参数保留到详情', () => {
    const toolOnlyReplay: SessionReplay = {
      events: 1,
      runs: [
        {
          runId: 'run-tool-only',
          turns: 1,
          warnings: [],
          entries: [
            {
              kind: 'assistant',
              seq: 1,
              reasoning: '先加载技能，再核对资料。',
              toolCalls: [
                {
                  callId: 'call-skill',
                  name: 'Skill',
                  seq: 1,
                  input: { skill: 'ai-nslide-headless-v1' },
                },
              ],
            },
          ],
        },
      ],
    };

    const assistant = trajectoryOf(toolOnlyReplay).records[0];

    expect(assistant?.summary).toBe('调用 Skill');
    expect(assistant?.detail).toMatchObject({
      reasoning: '先加载技能，再核对资料。',
      toolCalls: [
        {
          name: 'Skill',
          input: { skill: 'ai-nslide-headless-v1' },
        },
      ],
    });
  });

  it('把会话、审批、协作与上下文整理记录投影为可读语义，不暴露内部事件名', () => {
    const semanticReplay: SessionReplay = {
      events: 6,
      runs: [
        {
          runId: 'run-semantic',
          turns: 1,
          warnings: [],
          entries: [
            { kind: 'session-started', seq: 1, sessionId: 's1', cwd: '/workspace' },
            {
              kind: 'session-forked',
              seq: 2,
              parentSessionId: 'parent',
              parentSeq: 9,
              seedCount: 8,
            },
            {
              kind: 'approval-resolved',
              seq: 3,
              approvalId: 'a1',
              auditId: 'audit1',
              decision: 'allowed-once',
              source: 'user',
            },
            {
              kind: 'member-wakeup',
              seq: 4,
              text: '资料检索已完成。',
              member: '检索成员',
              workItemId: 'w1',
              status: 'completed',
            },
            {
              kind: 'compaction-lock',
              seq: 5,
              phase: 'started',
              compactionId: 'c1',
              candidateSeq: 7,
              throughSeq: 6,
              instruction: '保留所有未完成事项。',
            },
            {
              kind: 'compaction-lock',
              seq: 6,
              phase: 'finished',
              compactionId: 'c1',
              outcome: 'completed',
              summarySeq: 42,
            },
          ],
        },
      ],
    };

    const records = trajectoryOf(semanticReplay).records;
    expect(records.map((record) => record.title)).toEqual([
      '会话开始',
      '会话派生',
      '审批结果',
      '协作通知',
      '上下文整理',
      '上下文整理',
    ]);
    expect(records.map((record) => record.summary)).toEqual([
      '会话已开始',
      '从已有会话派生 · 复制 8 条记录',
      '已允许本次操作',
      '资料检索已完成。',
      '开始整理上下文 · 实际整理至记录 #6',
      '已完成 · 摘要写入记录 #42',
    ]);
    expect(records[4]?.detail).toMatchObject({ text: '保留所有未完成事项。' });
  });

  it('把审批请求投影为可读操作，并把关联参数放入详情而不暴露内部标识', () => {
    const approvalReplay: SessionReplay = {
      events: 1,
      runs: [
        {
          runId: 'run-approval',
          turns: 1,
          warnings: [],
          entries: [
            {
              kind: 'approval-requested',
              seq: 1,
              approvalId: 'approval-1',
              callId: 'call-approval',
              toolName: 'Bash',
              actionSummary: '执行项目测试',
              mode: 'standard',
              modeSource: 'user-default',
              input: { command: 'pnpm test' },
            },
          ],
        },
      ],
    };

    const approval = trajectoryOf(approvalReplay).records[0];

    expect(approval).toMatchObject({
      title: '审批请求',
      summary: 'Bash · 执行项目测试',
      detail: {
        text: '执行项目测试',
        input: { toolName: 'Bash', input: { command: 'pnpm test' } },
        mode: 'standard',
        modeSource: 'user-default',
      },
    });
    expect(approval?.detail).not.toHaveProperty('callId');
  });

  it('把扩展登记的安全正文提升为账本摘要与详情内容', () => {
    const text = '回答与思考都使用用户提问所使用的语言。\n命令输出不作为语言参照。';
    const runtimeReplay: SessionReplay = {
      events: 2,
      runs: [
        {
          runId: 'run-runtime',
          turns: 1,
          warnings: [],
          entries: [
            {
              kind: 'other',
              seq: 1,
              eventType: 'extension',
              extType: 'topos.language.reminder',
              extensionPayload: { text },
            },
            {
              kind: 'other',
              seq: 2,
              eventType: 'extension',
              extType: 'topos.memory.context',
              extensionPayload: { records: [{ text: '第一条记忆' }, { text: '第二条记忆' }] },
            },
          ],
        },
      ],
    };

    const [record, memory] = trajectoryOf(runtimeReplay).records;

    expect(record?.summary).toBe('回答与思考都使用用户提问所使用的语言。 命令输出不作为语言参照。');
    expect(record?.detail).toMatchObject({
      text,
      extensionPayload: { text },
      projectionState: 'projected-extension',
      sourceMeaning: 'language-reminder',
    });
    expect(memory?.summary).toBe('第一条记忆 第二条记忆');
    expect(memory?.detail).toMatchObject({ text: '第一条记忆\n\n第二条记忆' });
  });

  it('把空记忆快照说明为正常空态，不回退到内部扩展标识', () => {
    const emptyMemoryReplay: SessionReplay = {
      events: 1,
      runs: [
        {
          runId: 'run-memory',
          turns: 1,
          warnings: [],
          entries: [
            {
              kind: 'other',
              seq: 1,
              eventType: 'extension',
              extType: 'topos.memory.context',
              extensionPayload: { records: [], degraded: false },
            },
          ],
        },
      ],
    };

    const record = trajectoryOf(emptyMemoryReplay).records[0];

    expect(record?.title).toBe('记忆上下文');
    expect(record?.summary).toBe('本轮没有可用记忆');
    expect(record?.detail).toMatchObject({ text: '本轮没有可用记忆' });
  });

  it('把核心工具清单转成数量摘要与可读内容', () => {
    const toolInventoryReplay = {
      events: 1,
      runs: [
        {
          runId: 'run-tools',
          turns: 1,
          warnings: [],
          entries: [
            {
              kind: 'run-tools',
              seq: 1,
              tools: [
                { name: 'read', description: '读取文件', inputSchema: { type: 'object' } },
                { name: 'edit', description: '编辑文件', inputSchema: { type: 'object' } },
              ],
            },
          ],
        },
      ],
    } as unknown as SessionReplay;

    const record = trajectoryOf(toolInventoryReplay).records[0];

    expect(record?.title).toBe('工具清单');
    expect(record?.summary).toBe('本轮启用 2 个工具：read、edit');
    expect(record?.detail).toMatchObject({
      text: '本轮启用 2 个工具\n\nread\n读取文件\n\nedit\n编辑文件',
    });
  });

  it('旧版运行服务把核心工具清单降级为未知记录时，给出事实类别、缺失原因与恢复动作', () => {
    const staleReplay: SessionReplay = {
      events: 1,
      runs: [
        {
          runId: 'run-stale-tools',
          turns: 1,
          warnings: [],
          entries: [{ kind: 'other', seq: 1, eventType: 'run.tools' }],
        },
      ],
    };

    const record = trajectoryOf(staleReplay).records[0];

    expect(record).toMatchObject({
      status: 'incomplete',
      detail: {
        projectionState: 'stale-known-event',
        sourceMeaning: 'tool-inventory',
        recovery: 'restart-desktop',
      },
    });
  });

  it('未登记安全载荷的扩展记录明确说明隐私降级，不把内部标识冒充内容', () => {
    const privateReplay: SessionReplay = {
      events: 1,
      runs: [
        {
          runId: 'run-private-extension',
          turns: 1,
          warnings: [],
          entries: [
            {
              kind: 'other',
              seq: 1,
              eventType: 'extension',
              extType: 'private.event',
            },
          ],
        },
      ],
    };

    const record = trajectoryOf(privateReplay).records[0];

    expect(record).toMatchObject({
      status: 'incomplete',
      detail: {
        projectionState: 'private-extension',
        sourceMeaning: 'extension-event',
        recovery: 'none',
      },
    });
  });
});

describe('presented 条目（G2 / U5）', () => {
  it('按描述生成上下文记录：标题取标签，摘要取描述摘要，详情取文本块', () => {
    const replay: SessionReplay = {
      events: 1,
      runs: [
        {
          runId: 'run-presented',
          turns: 1,
          warnings: [],
          entries: [
            {
              kind: 'presented',
              seq: 1,
              eventType: 'extension',
              extType: 'plugin.p_eA.card',
              owner: 'p_eA',
              display: {
                title: '合成卡片',
                tag: '合成',
                summary: '一行摘要',
                blocks: [
                  { kind: 'text', text: '正文一' },
                  { kind: 'text', text: '正文二' },
                ],
              },
            },
          ],
        },
      ],
    };

    const [record] = trajectoryOf(replay).records;

    expect(record).toMatchObject({
      lane: 'input',
      kind: 'presented',
      title: '合成',
      status: 'completed',
    });
    expect(record?.summary).toBe('一行摘要');
    expect(record?.detail).toMatchObject({
      text: '正文一\n\n正文二',
      projectionState: 'projected-extension',
      sourceMeaning: 'extension-event',
    });
  });
});
