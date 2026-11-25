import { afterEach, describe, expect, it } from 'vitest';
import { makeLoopFixture, type LoopFixture } from '@/testing/loop-fixture';
import { deriveMessages } from '@/session/derive';
import { canonicalSessionEventDigest } from '@/session/projection-materialization';
import { userReceiptOf, segmentReceiptOf } from '@/session/source-receipts';
import { visibilityOf } from '@/session/visibility';
import type { SessionEvent } from '@/session/types';

let fixture: LoopFixture | undefined;
afterEach(async () => fixture?.cleanup());
const source: SessionEvent[] = [
  { type: 'user.message', text: '旧长正文及其完整要求' },
  { type: 'assistant.message', text: '旧交互完成' },
  { type: 'user.message', text: '当前交互必须完整保留' },
];
const ref = (seq: number) => ({ seq, digest: canonicalSessionEventDigest(source[seq - 1]!) });
const event = (): SessionEvent =>
  ({
    type: 'session.view-commit',
    version: 1,
    sourceSessionId: 's',
    baseThroughSeq: 3,
    edits: [
      {
        kind: 'user',
        sources: [ref(1)],
        text: userReceiptOf(
          { seq: 1, value: { type: 'user.message', text: '旧长正文及其完整要求' } },
          { locator: 'body', bytes: new TextEncoder().encode('旧长正文及其完整要求').byteLength },
        ),
        archive: {
          locator: 'body',
          bytes: new TextEncoder().encode('旧长正文及其完整要求').byteLength,
        },
        length: '旧长正文及其完整要求'.length,
      },
    ],
  }) as unknown as SessionEvent;
const project = (events: SessionEvent[]) =>
  deriveMessages(
    's',
    events.map((value, index) => ({ seq: index + 1, value })),
  );

describe('持久工作集视图', () => {
  it('机械折叠旧用户正文并保留当前输入，来源变为部分在场', () => {
    const history = project([...source, event()]);
    expect(history.messages[0]?.content).toEqual([
      {
        kind: 'text',
        text: userReceiptOf(
          { seq: 1, value: { type: 'user.message', text: '旧长正文及其完整要求' } },
          { locator: 'body', bytes: new TextEncoder().encode('旧长正文及其完整要求').byteLength },
        ),
      },
    ]);
    expect(history.messages[2]?.content).toEqual([{ kind: 'text', text: '当前交互必须完整保留' }]);
    expect(visibilityOf(ref(1), history).representation).toBe('partial');
    expect(visibilityOf(ref(3), history).representation).toBe('original');
  });

  it('当前交互跨工具步骤时最早输入不能折叠', async () => {
    fixture = await makeLoopFixture([], { sessionId: 's' });
    await fixture.log.append([
      source[0]!,
      { type: 'assistant.message', toolCalls: [{ callId: 'a', name: 'read' }] },
      { type: 'tool.result', callId: 'a', name: 'read', output: '结果' },
      source[2]!,
    ]);
    const invalid = { ...event(), baseThroughSeq: 4 } as SessionEvent;
    await expect(fixture.log.append([invalid])).rejects.toThrow();
    expect(await fixture.log.lastSeq()).toBe(4);
  });
});

describe('稀疏覆盖与恢复', () => {
  it('摘要只覆盖明确来源，用户要求与新尾部原样保留，完整恢复变为等价在场', () => {
    const segment = {
      ...event(),
      edits: [
        {
          kind: 'segment',
          sources: [ref(2)],
          text: segmentReceiptOf([ref(2)], { locator: 'segment', bytes: 20 }),
          archive: { locator: 'segment', bytes: 20 },
        },
      ],
    } as SessionEvent;
    const folded = project([...source, segment]);
    expect(visibilityOf(ref(2), folded).representation).toBe('hidden');
    expect(folded.messages[0]?.content).toEqual(project(source).messages[0]?.content);
    const restored = project([
      ...source,
      segment,
      {
        type: 'session.view-commit',
        version: 1,
        sourceSessionId: 's',
        baseThroughSeq: 4,
        edits: [{ kind: 'restore', sources: [ref(2)] }],
      },
    ]);
    expect(restored.messages.map(({ role, content }) => ({ role, content }))).toEqual(
      project(source).messages.map(({ role, content }) => ({ role, content })),
    );
    expect(visibilityOf(ref(2), restored).representation).toBe('equivalent');
  });

  it('不完整工具覆盖与普通用户摘要均整批拒写', async () => {
    fixture = await makeLoopFixture([], { sessionId: 's' });
    await fixture.log.append(source);
    const invalid = {
      ...event(),
      edits: [
        {
          kind: 'segment',
          sources: [ref(1)],
          text: '不允许的用户摘要',
          archive: { locator: 'bad', bytes: 1 },
        },
      ],
    } as SessionEvent;
    await expect(fixture.log.append([invalid])).rejects.toThrow();
    expect(await fixture.log.lastSeq()).toBe(3);
  });

  it('后到的旧前缀摘要使所有旧视图编辑失效，包括未覆盖正文', () => {
    const summary: SessionEvent = {
      type: 'extension',
      extType: 'fixture.legacy',
      payload: {},
      modelProjection: {
        version: 1,
        kind: 'operation',
        operation: {
          kind: 'replace',
          role: 'user',
          replacesThroughSeq: 0,
          content: [{ kind: 'text', text: '旧历史边界' }],
        },
      },
    };
    const baseline = project([...source, summary]);
    expect(
      project([...source, event(), summary]).messages.map(({ role, content }) => ({
        role,
        content,
      })),
    ).toEqual(baseline.messages.map(({ role, content }) => ({ role, content })));
  });
});

describe('视图守卫的区分性反例', () => {
  it('丢弃用户机械提示或改坏来源哈希均拒写，原日志不变', async () => {
    fixture = await makeLoopFixture([], { sessionId: 's' });
    await fixture.log.append(source);
    const good = event();
    if (good.type !== 'session.view-commit' || good.edits[0]?.kind !== 'user') {
      throw Error('fixture');
    }
    for (const edit of [
      { ...good.edits[0], text: '无折叠提示的首尾' },
      { ...good.edits[0], sources: [{ seq: 1, digest: 'wrong' }] },
    ]) {
      await expect(fixture.log.append([{ ...good, edits: [edit] }])).rejects.toThrow();
      expect(await fixture.log.lastSeq()).toBe(3);
    }
  });
  it('待闭合工具事务中延后的来源不是完整在场', () => {
    const events: SessionEvent[] = [
      { type: 'assistant.message', toolCalls: [{ callId: 'open', name: 'read' }] },
      { type: 'user.message', text: '等待工具完成的新要求' },
    ];
    const records = events.map((value, index) => ({ seq: index + 1, value }));
    const history = deriveMessages('s', records);
    expect(history.messages.map((message) => message.role)).toEqual(['assistant']);
    expect(
      visibilityOf({ seq: 2, digest: canonicalSessionEventDigest(events[1]!) }, history)
        .representation,
    ).toBe('hidden');
  });
  it('工具片段必须同时包含全部配对调用和结果', async () => {
    fixture = await makeLoopFixture([], { sessionId: 's' });
    const events: SessionEvent[] = [
      { type: 'user.message', text: '旧要求' },
      {
        type: 'assistant.message',
        toolCalls: [
          { callId: 'a', name: 'read' },
          { callId: 'b', name: 'read' },
        ],
      },
      { type: 'tool.result', callId: 'a', name: 'read', output: 'a' },
      { type: 'tool.result', callId: 'b', name: 'read', output: 'b' },
      { type: 'assistant.message', text: '结束' },
      { type: 'user.message', text: '新要求' },
    ];
    await fixture.log.append(events);
    const refs = [2, 3].map((seq) => ({
      seq,
      digest: canonicalSessionEventDigest(events[seq - 1]!),
    }));
    const archive = { locator: 'bad', bytes: 1 };
    await expect(
      fixture.log.append([
        {
          type: 'session.view-commit',
          version: 1,
          sourceSessionId: 's',
          baseThroughSeq: 6,
          edits: [
            { kind: 'segment', sources: refs, archive, text: segmentReceiptOf(refs, archive) },
          ],
        },
      ]),
    ).rejects.toThrow();
    expect(await fixture.log.lastSeq()).toBe(6);
  });
});
