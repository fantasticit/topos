import { JsonLines } from '../json-lines.js';
import { failureDetail } from './provider-error.js';
import type {
  ExternalAccess,
  ProcessSupervisor,
  ProviderAdapter,
  ProviderResult,
  ProviderTurn,
} from '../ports.js';
import { CodexEvents } from './codex-events.js';
import { JsonRpc } from './json-rpc.js';
import { prepareCodexSession } from './codex-session.js';
import { errorText, EventDelivery, providerEnvironment, record } from './shared.js';

export function createCodexAdapter(
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
): ProviderAdapter {
  return {
    preparesSession: true,
    summaryIsolation: 'read-only',
    run: (turn) => runCodex(supervisor, env, turn),
  };
}

/**
 * 档位 → Codex 的 `sandbox`。见 {@link ExternalAccess}；不给即最宽那一档。
 *
 * 三个字面量与协议 schema 里的 `SandboxMode` 枚举逐字一致
 * （`read-only` / `workspace-write` / `danger-full-access`，本机
 * `codex app-server generate-json-schema` 实测）。
 */
function codexSandbox(access: ExternalAccess | undefined): string {
  if (access === undefined || access.level === 'full') {
    return 'danger-full-access';
  }
  return access.level;
}

/**
 * 越界之后怎么办。缺省 `never`：越界由沙箱直接拒绝，不产生审批请求（P3 之前没有审批卡）。
 *
 * 「自动」档交给 Codex 自带的审查器：`approvalsReviewer: auto_review` 只审「审批请求」，而
 * `never` 下根本不会产生审批请求（schema `ApprovalsReviewer` 的说明），所以这一档必须配
 * `on-request`——与录制 `codex-auto-1796131969181.jsonl` 实测被接受的组合逐项一致。审查器判为
 * 仍需人确认的请求到达本插件时由 `JsonRpc` 回拒绝（P1 越界一律拒）。
 */
function codexApproval(access: ExternalAccess | undefined): {
  readonly approvalPolicy: string;
  readonly approvalsReviewer?: string;
} {
  return access?.level === 'workspace-write' && access.nativeReview === true
    ? { approvalPolicy: 'on-request', approvalsReviewer: 'auto_review' }
    : { approvalPolicy: 'never' };
}

/**
 * **cwd 之外还够得着哪些，走配置覆盖。**
 *
 * `ThreadStartParams` 上没有这样一个字段，但它有 `config`
 * （`additionalProperties: true`，等价于命令行 `-c` 的点路径覆盖），而
 * `SandboxWorkspaceWrite.writable_roots` 收的正是一份目录清单——两者都在本机生成的
 * 协议 schema 里核对过。
 *
 * **只在可写档下给**：只读档整盘可读、放行档没有限制，那两档写了也只是噪音，
 * 而噪音会让后来的人以为这一格在那两档上也起作用。
 */
function codexWorkspaceConfig(access: ExternalAccess | undefined): {
  readonly config?: Record<string, unknown>;
} {
  const roots = access?.extraDirs ?? [];
  if (access?.level !== 'workspace-write' || (roots.length === 0 && !access.allowNetwork)) {
    return {};
  }
  return {
    config: {
      sandbox_workspace_write: {
        ...(roots.length === 0 ? {} : { writable_roots: [...roots] }),
        ...(access.allowNetwork ? { network_access: true } : {}),
      },
    },
  };
}

async function initialize(rpc: JsonRpc, events: CodexEvents, turn: ProviderTurn) {
  await rpc.request('initialize', {
    clientInfo: { name: 'topos', title: 'Topos', version: '0.0.1' },
    capabilities: { experimentalApi: false },
  });
  await rpc.notification('initialized');
  const summaryConfig = turn.purpose ? await summaryConfigOf(rpc) : undefined;
  const common = {
    cwd: turn.cwd,
    ...codexApproval(turn.purpose ? undefined : turn.access),
    /*
     * **档位与 Codex 自己那三档一一对应**（`read-only` / `workspace-write` /
     * `danger-full-access`）。不给即最宽——外部 Agent 那条路上用户刚刚亲手授权过这一次，
     * 它此前就是这么跑的。
     *
     * **如实记一笔：这三个字面量是二手证据。** 本机没装 Codex，核对的是官方文档；
     * `danger-full-access` 那一个是本插件原本就在用的，另外两个装上之后应当再核一次。
     */
    sandbox: turn.purpose ? 'read-only' : codexSandbox(turn.access),
    ...codexWorkspaceConfig(turn.purpose ? undefined : turn.access),
    ...(turn.profile.model === undefined ? {} : { model: turn.profile.model }),
  };
  const { response, continuity } = await prepareCodexSession(rpc, turn, {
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
  });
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
  return finishCodex(delivery, events, status, diagnostics);
}

async function finishCodex(
  delivery: EventDelivery,
  events: CodexEvents,
  status: ProviderResult['status'],
  diagnostics: string,
): Promise<ProviderResult> {
  if (status === 'failed') {
    events.error = failureDetail(
      events.error,
      diagnostics,
      'Codex 未返回成功结果，请检查程序版本与登录状态后重试。',
    );
  }
  const cause = status === 'failed' ? events.errorCause : undefined;
  if (events.error !== undefined) {
    delivery.emit({
      kind: 'error',
      message: events.error,
      ...(cause === undefined ? {} : { cause }),
    });
  }
  delivery.emit({ kind: 'terminal', status });
  await delivery.flush();
  return {
    status,
    ...(events.usage ? { usage: events.usage } : {}),
    ...(events.threadId === undefined ? {} : { sessionId: events.threadId }),
    ...(events.error === undefined ? {} : { error: events.error }),
    ...(cause === undefined ? {} : { cause }),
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
  const { id, continuity } = await initialize(rpc, events, turn);
  const prompt = turn.preparePrompt
    ? await turn.preparePrompt({
        continuity,
        sessionId: id,
      })
    : turn.prompt;
  // **档案上写了就用档案的**：那是用户自己选的；没写才回退到这个模型的默认推理档。
  const effort = turn.profile.effort ?? (await modelEffort(rpc, turn.profile.model));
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
