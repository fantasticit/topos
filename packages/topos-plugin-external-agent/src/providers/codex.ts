import { JsonLines } from '../json-lines.js';
import type { ProcessSupervisor, ProviderAdapter, ProviderResult, ProviderTurn } from '../ports.js';
import { isEngineProfile } from '../engine/engines.js';
import { CodexEvents } from './codex-events.js';
import { readCodexModels } from './codex-models.js';
import {
  CODEX_INITIALIZE,
  codexThreadParams,
  defaultEffortOf,
  settleCodex,
} from './codex-params.js';
import { JsonRpc } from './json-rpc.js';
import { prepareCodexSession } from './codex-session.js';
import { CodexHosts } from './codex-thread.js';
import { errorText, EventDelivery, providerEnvironment, record } from './shared.js';

/**
 * 引擎会话（模型优先、整会话由本机程序持有）的轮次进该用户的常驻宿主（P2-6，`codex-thread.ts`：
 * 每工作区一个 app-server、多 thread）；摘要轮次、召唤与成员任务仍是每轮一个 `app-server` 进程——
 * 它们要按进程环境下发消息桥令牌，常驻进程无法逐轮换令牌（`p2-plan.md` §1(c)/R6）。是否持有会话只在
 * 这一处判定，任务执行据此给轮次带上会话键、不开每轮消息桥（`provider-execution.ts`）。
 *
 * `hosts` 由组合根传入时与列模型共用同一份常驻宿主（`node/host-runtime.ts`）；不传就自建一份。
 */
export function createCodexAdapter(
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
  options: { readonly hosts?: CodexHosts } = {},
): ProviderAdapter {
  const hosts = options.hosts ?? new CodexHosts({ supervisor, env });
  return {
    preparesSession: true,
    summaryIsolation: 'read-only',
    persistentSession: (profile) => isEngineProfile(profile),
    run: (turn) =>
      turn.sessionKey !== undefined && turn.purpose === undefined
        ? hosts.run(turn)
        : runCodex(supervisor, env, turn),
    dispose: () => hosts.dispose(),
  };
}

async function initialize(rpc: JsonRpc, events: CodexEvents, turn: ProviderTurn) {
  await rpc.request('initialize', { ...CODEX_INITIALIZE });
  await rpc.notification('initialized');
  const summaryConfig = turn.purpose ? await summaryConfigOf(rpc) : undefined;
  const common = codexThreadParams(turn);
  const { response, continuity } = await prepareCodexSession(
    (method, params) => rpc.request(method, params),
    turn,
    {
      ...common,
      ...(summaryConfig ? { config: summaryConfig } : {}),
      ...(turn.bridge
        ? {
            config: {
              ...record(common.config),
              'mcp_servers.topos_conversation': {
                url: turn.bridge.url,
                bearer_token_env_var: 'TOPOS_BRIDGE_TOKEN',
              },
            },
          }
        : {}),
    },
  );
  const id = record(response.thread).id;
  if (typeof id !== 'string') {
    throw new Error('外部程序返回了无效或不匹配的线程标识。');
  }
  events.threadId = id;
  if (typeof response.model === 'string') {
    await turn.emit({
      kind: 'observation',
      data: { type: 'provider-model', model: response.model },
    });
  }
  await turn.emit({ kind: 'session', sessionId: id });
  return { id, continuity };
}

/** 先读服务器名再逐个停用，避免只读文件沙箱之外仍有可写远程工具。 */
async function summaryConfigOf(rpc: JsonRpc): Promise<Record<string, unknown>> {
  const response = await rpc.request('config/read', { includeLayers: false });
  if (!response.config || typeof response.config !== 'object' || Array.isArray(response.config)) {
    throw new Error('摘要无法确认工具配置，已停止摘要。');
  }
  const servers = record(record(response.config).mcp_servers);
  const config: Record<string, unknown> = {
    web_search: 'disabled',
    'apps._default.enabled': false,
    // CLI 即使禁用也校验传输定义；不能凭空构造只有 enabled 的服务器。
    'mcp_servers.topos_conversation': { enabled: false, url: 'http://127.0.0.1:1/mcp' },
  };
  for (const name of Object.keys(servers)) {
    if (!/^[a-zA-Z0-9_-]+$/u.test(name)) {
      throw new Error('无法安全隔离摘要工具配置。');
    }
    config[`mcp_servers.${name}.enabled`] = false;
  }
  for (const name of Object.keys(record(record(response.config).apps))) {
    if (!/^[a-zA-Z0-9_-]+$/u.test(name)) {
      throw new Error('无法安全隔离摘要应用配置。');
    }
    config[`apps.${name}.enabled`] = false;
  }
  return config;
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
  let diagnostics = '';
  const child = await supervisor.launch({
    command: turn.profile.command,
    // stdio 是 app-server 的跨版本缺省；不依赖较新版本才公开的 `--listen` 参数。
    args: ['app-server'],
    cwd: turn.cwd,
    env: {
      ...providerEnvironment(env),
      ...(turn.bridge ? { TOPOS_BRIDGE_TOKEN: turn.bridge.token } : {}),
    },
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
      const text = stderr.decode(bytes, { stream: true });
      diagnostics = `${diagnostics}${text}`.slice(-8192);
      delivery.emit({
        kind: 'observation',
        data: { stderr: text },
      });
    },
  });
  rpc.child = child;
  let stopping = false;
  let cancelling: Promise<unknown> | undefined;
  void child.exited.then((exit) => {
    if (!stopping && (!events.finished || exit.code !== 0 || exit.error !== undefined)) {
      events.error ??=
        exit.error ?? (diagnostics.trim() || `外部程序在轮次结束前退出（${String(exit.code)}）。`);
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
      diagnostics = `${diagnostics}${rest}`.slice(-8192);
      delivery.emit({ kind: 'observation', data: { stderr: rest } });
    }
  }
  if (turn.signal.aborted) {
    status = 'cancelled';
  } else if (events.error !== undefined) {
    status = 'failed';
  }
  return settleCodex(delivery, events, status, diagnostics);
}

async function startTurn(rpc: JsonRpc, events: CodexEvents, turn: ProviderTurn): Promise<void> {
  const { id, continuity } = await initialize(rpc, events, turn);
  const prompt = turn.preparePrompt
    ? await turn.preparePrompt({
        continuity,
        sessionId: id,
      })
    : turn.prompt;
  // **档案上写了就用档案的**：那是用户自己选的；没写才回退到这个模型的默认推理档。
  const effort =
    turn.profile.effort ??
    (turn.profile.model === undefined
      ? undefined
      : defaultEffortOf(
          await readCodexModels((method, params) => rpc.request(method, params)),
          turn.profile.model,
        ));
  events.start();
  const response = await rpc.request('turn/start', {
    threadId: id,
    input: [{ type: 'text', text: prompt }],
    ...(effort === undefined ? {} : { effort }),
  });
  const turnId = record(response.turn).id;
  if (typeof turnId === 'string') {
    events.turnId = turnId;
  }
}
