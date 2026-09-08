import { JsonLines } from '../json-lines.js';
import type { ProcessSupervisor, ProviderAdapter, ProviderResult, ProviderTurn } from '../ports.js';
import { CodexEvents } from './codex-events.js';
import { JsonRpc } from './json-rpc.js';
import { errorText, EventDelivery, providerEnvironment, record } from './shared.js';

export function createCodexAdapter(
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
): ProviderAdapter {
  return { run: (turn) => runCodex(supervisor, env, turn) };
}

async function initialize(rpc: JsonRpc, events: CodexEvents, turn: ProviderTurn): Promise<string> {
  await rpc.request('initialize', {
    clientInfo: { name: 'topos', title: 'Topos', version: '0.0.1' },
    capabilities: { experimentalApi: false },
  });
  await rpc.notification('initialized');
  const common = {
    cwd: turn.cwd,
    approvalPolicy: 'never',
    sandbox: 'danger-full-access',
    ...(turn.profile.model === undefined ? {} : { model: turn.profile.model }),
  };
  const response = await rpc.request(
    turn.sessionId === undefined ? 'thread/start' : 'thread/resume',
    {
      ...common,
      ...(turn.sessionId === undefined ? {} : { threadId: turn.sessionId }),
    },
  );
  const id = record(response.thread).id;
  if (typeof id !== 'string' || (turn.sessionId !== undefined && id !== turn.sessionId)) {
    throw new Error('外部程序返回了无效或不匹配的线程标识。');
  }
  events.threadId = id;
  await turn.emit({ kind: 'session', sessionId: id });
  return id;
}

async function runCodex(
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
  turn: ProviderTurn,
): Promise<ProviderResult> {
  if (turn.signal.aborted) {
    return { status: 'cancelled' };
  }
  const delivery = new EventDelivery(turn);
  const events = new CodexEvents(delivery);
  const rpc = new JsonRpc((method, params) => events.receive(method, params));
  const parser = new JsonLines((raw) => rpc.receive(raw));
  const stderr = new TextDecoder();
  const child = await supervisor.launch({
    command: turn.profile.command,
    args: ['app-server', '--listen', 'stdio://'],
    cwd: turn.cwd,
    env: providerEnvironment(env),
    stdout(bytes) {
      try {
        parser.push(bytes);
      } catch (error) {
        events.error = errorText(error);
        rpc.close(new Error(events.error));
        events.finish('failed');
      }
    },
    stderr(bytes) {
      delivery.emit({
        kind: 'observation',
        data: { stderr: stderr.decode(bytes, { stream: true }) },
      });
    },
  });
  rpc.child = child;
  let stopping = false;
  let cancelling: Promise<unknown> | undefined;
  void child.exited.then((exit) => {
    if (!stopping && (!events.finished || exit.code !== 0 || exit.error !== undefined)) {
      events.error = exit.error ?? `外部程序在轮次结束前退出（${String(exit.code)}）。`;
      rpc.close(new Error(events.error));
      events.finish('failed');
    }
  });
  const cancel = () => {
    if (events.threadId !== undefined && events.turnId !== undefined) {
      cancelling = rpc
        .request('turn/interrupt', { threadId: events.threadId, turnId: events.turnId }, 2_000)
        .catch(() => undefined)
        .finally(() => child.stop());
    } else {
      void child.stop();
    }
    events.finish('cancelled');
  };
  turn.signal.addEventListener('abort', cancel, { once: true });
  let status: ProviderResult['status'] = 'failed';
  try {
    if (turn.signal.aborted) {
      cancel();
    } else {
      await startTurn(rpc, events, turn);
    }
    status = await events.completed;
  } catch (error) {
    events.error = errorText(error);
  } finally {
    stopping = true;
    turn.signal.removeEventListener('abort', cancel);
    await cancelling;
    rpc.close(new Error('外部轮次已结束。'));
    await child.stop();
    const rest = stderr.decode();
    if (rest !== '') {
      delivery.emit({ kind: 'observation', data: { stderr: rest } });
    }
  }
  if (turn.signal.aborted) {
    status = 'cancelled';
  } else if (events.error !== undefined) {
    status = 'failed';
  }
  if (events.error !== undefined) {
    delivery.emit({ kind: 'error', message: events.error });
  }
  delivery.emit({ kind: 'terminal', status });
  await delivery.flush();
  return {
    status,
    ...(events.usage ? { usage: events.usage } : {}),
    ...(events.threadId === undefined ? {} : { sessionId: events.threadId }),
    ...(events.error === undefined ? {} : { error: events.error }),
  };
}

async function modelEffort(
  rpc: JsonRpc,
  selected: string | undefined,
): Promise<string | undefined> {
  if (selected === undefined) {
    return undefined;
  }
  const response = await rpc.request('model/list', {});
  const models = Array.isArray(response.data) ? response.data.map(record) : [];
  const model = models.find((item) => item.model === selected || item.id === selected);
  return typeof model?.defaultReasoningEffort === 'string'
    ? model.defaultReasoningEffort
    : undefined;
}

async function startTurn(rpc: JsonRpc, events: CodexEvents, turn: ProviderTurn): Promise<void> {
  const id = await initialize(rpc, events, turn);
  const effort = await modelEffort(rpc, turn.profile.model);
  events.start();
  const response = await rpc.request('turn/start', {
    threadId: id,
    input: [{ type: 'text', text: turn.prompt }],
    ...(effort === undefined ? {} : { effort }),
  });
  const turnId = record(response.turn).id;
  if (typeof turnId === 'string') {
    events.turnId = turnId;
  }
}
