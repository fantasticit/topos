import type {
  PluginCliSession,
  PluginCliSessionHost,
  PluginCliSessionInvocation,
} from '@topos/plugin-node-api';

import { createInProcessTransportPair } from '../transport/inproc.js';
import type { ReplSession } from '../repl/types.js';
import { readConfig } from './config.js';
import { driveConnection, replMode, type RunCommandDeps } from './run.js';
import { serveRun } from './serve.js';

type HostDeps = Pick<RunCommandDeps, 'io' | 'env' | 'homedir' | 'isTty' | 'mount' | 'now' | 'repl'>;

/** 每一轮开跑前的平台记账（例如写下会话归属）；失败即这一轮不开跑。 */
type BeforeTurn = (session: {
  readonly sessionId: string;
  readonly workspaceId: string;
}) => Promise<void>;

function adaptSession(session: PluginCliSession, beforeTurn?: BeforeTurn): ReplSession {
  return {
    get sessionId() {
      return session.sessionId;
    },
    get workspaceId() {
      return session.workspaceId;
    },
    get modelName() {
      return session.modelName;
    },
    get ledger() {
      return session.ledger;
    },
    ...(session.enqueue === undefined ? {} : { enqueue: (text: string) => session.enqueue!(text) }),
    async beginTurn(spec) {
      await beforeTurn?.({ sessionId: session.sessionId, workspaceId: session.workspaceId });
      const pair = createInProcessTransportPair();
      const finished = serveRun({
        server: pair.server,
        runId: spec.runId,
        body: (channel) => session.beginTurn(spec, channel),
      });
      return { client: pair.client, finished };
    },
    renew: () => session.renew(),
    useModel: (model) => session.useModel(model),
    listWorkspaces: () => session.listWorkspaces(),
    useWorkspace: (workspace) => session.useWorkspace(workspace),
    dispose: () => session.dispose(),
  };
}

async function executeInvocation(
  invocation: PluginCliSessionInvocation,
  deps: HostDeps,
  beforeTurn?: BeforeTurn,
): Promise<number> {
  const session = adaptSession(await invocation.openSession(), beforeTurn);
  const args = {
    kind: 'run' as const,
    prompt: invocation.prompt,
    promptFile: undefined,
    json: invocation.json,
    interactive: invocation.interactive,
    maxTurns: invocation.maxTurns,
    sessionId: invocation.sessionId,
    transport: 'inproc' as const,
  };
  const runDeps: RunCommandDeps = {
    ...deps,
    connect: async () => {
      throw new Error('插件持续会话不得调用主模型连接器。');
    },
  };
  try {
    if (invocation.prompt === undefined || invocation.prompt.trim() === '') {
      return await replMode(
        args,
        { ...runDeps, repl: { ...deps.repl, openSession: async () => session } },
        readConfig(deps.env),
      );
    }
    const runId = `plugin-session-${deps.now?.() ?? Date.now()}`;
    deps.io.err(`会话：${session.sessionId}`);
    return await driveConnection(
      args,
      runDeps,
      await session.beginTurn({
        runId,
        prompt: invocation.prompt,
        maxTurns: invocation.maxTurns,
      }),
      runId,
    );
  } finally {
    await session.dispose();
  }
}

/**
 * 通用持续会话呈现器：插件只实现会话（`PluginCliSession`），终端 REPL、单轮驱动与
 * 帧渲染都在 CLI 这一侧。插件命令经 `PluginCliCommandContext.sessionHost` 拿到它。
 */
export function createPluginSessionHost(
  deps: HostDeps,
  beforeTurn?: BeforeTurn,
): PluginCliSessionHost {
  return Object.freeze({
    execute: (invocation: PluginCliSessionInvocation) =>
      executeInvocation(invocation, deps, beforeTurn),
  });
}
