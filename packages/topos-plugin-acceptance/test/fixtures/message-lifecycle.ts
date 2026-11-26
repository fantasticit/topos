import { parseServerFrame, type ServerFrame } from '@topos/core/protocol';
import { applyFrame, emptyTranscript, type TranscriptState } from '@topos/app/transcript';
import type { ToposHost } from '@/host.js';
import type { AgentEnvelope } from '@/types.js';

export function envelopeFrames(envelope: AgentEnvelope): readonly ServerFrame[] {
  let raw: readonly unknown[] = [];
  if (envelope.type === 'frames') {
    raw = envelope.frames;
  }
  if (envelope.type === 'frame') {
    raw = [envelope.frame];
  }
  return raw.flatMap((value) => {
    const decoded = parseServerFrame(value);
    return decoded.ok ? [decoded.frame] : [];
  });
}

export function transcriptSink(initial = emptyTranscript()) {
  let state: TranscriptState = initial;
  return {
    listener(envelope: AgentEnvelope): void {
      state = envelopeFrames(envelope).reduce(applyFrame, state);
    },
    get state() {
      return state;
    },
    get texts() {
      return state.rows
        .filter((row) => row.kind === 'text' && row.role === 'assistant')
        .map((row) => row.text);
    },
  };
}

export async function attachTranscript(
  host: ToposHost,
  sessionId: string,
  sink: ReturnType<typeof transcriptSink>,
) {
  host.onEnvelope(sink.listener);
  await host.replayHistory(sink.listener, sessionId);
  await host.attach(sink.listener, sessionId);
}

export function settlement(host: ToposHost, sessionId: string) {
  let started = false;
  let finish!: () => void;
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const stop = host.onEnvelope((envelope) => {
    if (envelope.type !== 'status' || envelope.sessionId !== sessionId) {
      return;
    }
    if (envelope.phase === 'running') {
      started = true;
    } else if (started && (envelope.phase === 'idle' || envelope.phase === 'error')) {
      finish();
    }
  });
  return { done, stop };
}

export function signalGate() {
  let resolve!: () => void;
  const promise = new Promise<void>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}
