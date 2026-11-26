import { expect, it } from 'vitest';
import { createServerJournal, unknownAgentEvent } from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';
import { deliverEnvelope } from '@/envelope.js';
import { createPluginSessionPresenter } from '@/plugin-session-presenter.js';
import { openWorkspace, withHost } from '@host-test/support.js';
import { attachTranscript, transcriptSink } from '@acceptance-test/fixtures/message-lifecycle.js';

const SESSION = 'lifecycle-attach';
const OWNER = '@fixture/voice';
function speech(id: string) {
  const type = pluginEventType(OWNER, 'speech');
  return unknownAgentEvent(type, {
    type,
    speech: { messageId: id, speaker: { name: id }, text: id, done: true },
  });
}

it.each([false, true])('活动journal=%s时，重开保持交错消息首次到达顺序', async (active) => {
  await withHost(async (host) => {
    await openWorkspace(host);
    await host.createSession(SESSION, 'w1');
    const live = transcriptSink();
    await attachTranscript(host, SESSION, live);
    const a = active ? host.journalOf(SESSION, 'a') : createServerJournal({ runId: 'a' });
    const b = createServerJournal({ runId: 'b' });
    host.emitFrame(SESSION, a.event(speech('a1')));
    host.emitFrame(SESSION, b.event(speech('b1')));
    host.emitFrame(SESSION, a.event(speech('a2')));
    const reopened = transcriptSink();
    await attachTranscript(host, SESSION, reopened);
    expect(live.texts).toEqual(['a1', 'b1', 'a2']);
    expect(reopened.texts).toEqual(live.texts);
  });
});

it('不同运行复用调用标识，内存补发和冷回放均保留各自最新工具进度', async () => {
  await withHost(async (host) => {
    await openWorkspace(host);
    await host.createSession(SESSION, 'w1');
    const live = transcriptSink();
    await attachTranscript(host, SESSION, live);
    const presenter = createPluginSessionPresenter(host, {
      id: OWNER,
      version: '1.0.0',
      generation: 1,
    });
    for (const runId of ['a', 'b']) {
      for (const bytes of [0, 10]) {
        await presenter.present(
          { workspaceId: 'w1', sessionId: SESSION },
          [{ type: 'tool.pending', name: 'Inspect', callId: 'c1', bytes }],
          { runId },
        );
      }
    }
    const reopened = transcriptSink();
    await attachTranscript(host, SESSION, reopened);
    const cold = transcriptSink();
    const stop = host.onEnvelope(cold.listener);
    // 冷回放入口单独读盘，避免内存中的会话跳过磁盘前缀。
    const { replayHistoryInto } = await import('@/history-replay.js');
    const workspace = await host.workspaceOf('w1');
    await replayHistoryInto({
      workspace,
      sessionId: SESSION,
      emit: (envelope) => deliverEnvelope(cold.listener, envelope),
    });
    stop();
    for (const view of [live, reopened, cold]) {
      expect(
        view.state.rows
          .filter((row) => row.kind === 'tool')
          .map((row) => [row.runId, row.argBytes]),
      ).toEqual([
        ['a', 10],
        ['b', 10],
      ]);
    }
  });
});
