import { describe, expect, it } from 'vitest';
import { replayEvents, type SessionEvent } from '@topos/core';
import {
  createServerJournal,
  REPLAY_NOTICE_CODES,
  unknownAgentEvent,
  type AgentEvent,
  type ExtensionSpeech,
  type ServerFrame,
} from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';

import {
  applyFrame,
  emptyTranscript,
  groupTurns,
  surfaceRows,
} from '@/features/conversation/model/transcript/transcript-model.js';

const OWNER = '@fixture/voice';

function speech(messageId: string, name: string, text = messageId): ExtensionSpeech {
  return { messageId, speaker: { name }, text, done: true };
}

function eventOf(value: ExtensionSpeech, owner = OWNER): AgentEvent {
  const type = pluginEventType(owner, 'speech');
  return unknownAgentEvent(type, { type, speech: value });
}

function liveFrames() {
  const journals = new Map<string, ReturnType<typeof createServerJournal>>();
  return (runId: string, event: AgentEvent): ServerFrame => {
    let journal = journals.get(runId);
    if (journal === undefined) {
      journal = createServerJournal({ runId });
      journals.set(runId, journal);
    }
    return journal.event(event);
  };
}

function textsOf(frames: readonly ServerFrame[]) {
  return frames.reduce(applyFrame, emptyTranscript()).rows.map((row) => row.text);
}

describe('带署名消息的顺序与归属', () => {
  const messages = [
    { runId: 'run-a', speech: speech('a1', '甲') },
    { runId: 'run-b', speech: speech('b1', '乙') },
    { runId: 'run-a', speech: speech('a2', '甲') },
  ];

  it.each(['live', 'replay'] as const)('%s 交错的新消息保持首次出现的顺序', (mode) => {
    const frame = liveFrames();
    const records = messages.map((message, index) => ({
      seq: index + 1,
      value: {
        type: 'extension',
        extType: pluginEventType(OWNER, 'presentation'),
        payload: {},
        modelProjection: { version: 1, kind: 'none' },
        uiPresentation: {
          version: 1,
          kind: 'agent-events',
          runId: message.runId,
          events: [eventOf(message.speech)],
        },
      } satisfies SessionEvent,
    }));
    const frames =
      mode === 'live'
        ? messages.map((message) => frame(message.runId, eventOf(message.speech)))
        : replayEvents(records, { preserveRunScope: true }).map((event) =>
            frame('replay-session', event),
          );
    const state = frames.reduce(applyFrame, emptyTranscript());
    expect(state.rows.filter((row) => row.kind === 'text').map((row) => row.text)).toEqual(
      messages.map((message) => message.speech.text),
    );
    const blocks = groupTurns(surfaceRows(state.rows)).filter(
      (block) => block.kind === 'assistant' && block.rows.some((row) => row.kind === 'text'),
    );
    expect(
      blocks.map((block) => (block.kind === 'assistant' ? block.rows[0]?.runId : null)),
    ).toEqual(messages.map((message) => message.runId));
  });

  it('交错后的增量和定稿仍更新原消息，重复帧和定稿后的追加不重复正文', () => {
    const frame = liveFrames();
    const start = speech('a1', '甲', 'part-');
    const first = frame('run-a', eventOf({ ...start, done: false }));
    const other = frame('run-b', eventOf(speech('b1', '乙')));
    const delta = frame('run-a', eventOf({ ...start, text: 'two', done: false }));
    const frozen = frame('run-a', eventOf({ ...start, text: 'part-two', replace: true }));
    const late = frame('run-a', eventOf({ ...start, text: 'ignored', done: false }));
    const frames = [first, other, delta];
    expect(textsOf(frames)).toEqual(['part-two', 'b1']);
    expect(textsOf([...frames, frozen, frozen, late])).toEqual(textsOf(frames));
  });

  it('同一发言者的新消息追加到用户新输入之后，保留原运行归属', () => {
    const frame = liveFrames();
    const frames = [
      frame('run-a', eventOf(speech('a1', '甲'))),
      frame('input-b', {
        type: 'notice',
        level: 'info',
        code: REPLAY_NOTICE_CODES.user,
        message: 'input',
      }),
      frame('run-a', eventOf(speech('a2', '甲'))),
    ];
    const state = frames.reduce(applyFrame, emptyTranscript());
    expect(state.rows.map((row) => row.runId)).toEqual(['run-a', 'input-b', 'run-a']);
    expect(state.rows.map((row) => row.role)).toEqual(['assistant', 'user', 'assistant']);
  });

  it('迟到的过程行仍回到所属运行，工具不会落进其他发言者的块', () => {
    const frame = liveFrames();
    const frames = [
      frame('run-a', eventOf(speech('a1', '甲'))),
      frame('run-b', eventOf(speech('b1', '乙'))),
      frame('run-a', { type: 'tool.started', callId: 'c1', name: 'Read', kind: 'read' }),
    ];
    const state = frames.reduce(applyFrame, emptyTranscript());
    expect(state.rows.map((row) => row.runId)).toEqual(['run-a', 'run-a', 'run-b']);
    const blocks = groupTurns(surfaceRows(state.rows));
    expect(blocks.map((block) => (block.kind === 'assistant' ? block.rows.length : 0))).toEqual([
      2, 1,
    ]);
  });

  it('相同消息标识在不同 owner 中互不覆盖', () => {
    const frame = liveFrames();
    const frames = [
      frame('run-a', eventOf(speech('same', '甲', 'first'))),
      frame('run-b', eventOf(speech('b1', '乙'))),
      frame('run-a', eventOf(speech('same', '甲', 'second'), '@fixture/other')),
    ];
    expect(textsOf(frames)).toEqual(['first', 'b1', 'second']);
  });
});
