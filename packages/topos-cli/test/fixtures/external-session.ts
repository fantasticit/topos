import type { PluginCliCommandContext, PluginCliSession } from '@topos/plugin-node-api';
import {
  createExternalLegacySession,
  type ExternalLegacyRunArgs,
} from '@topos/plugin-external-agent/legacy-run';

import { createInProcessTransportPair } from '@/transport/inproc.js';
import { openProcess } from '@/commands/runtime-scopes.js';
import { resolveHome, resolveSettings } from '@/commands/settings.js';
import { serveRun } from '@/commands/serve.js';
import type { EnvTable } from '@/commands/config.js';
import type { ReplSession } from '@/repl/types.js';
import type { ProcessSupervisor } from '@topos/plugin-node-api';
import { readExternalBinding, readExternalConfig } from '@topos/plugin-external-agent';
import { createExternalProcessPlatformFixture } from './external-process-platform.js';

interface Options {
  readonly env: EnvTable;
  readonly homedir?: string;
  readonly sessionId?: string;
  readonly agent?: string;
  readonly project?: string;
  readonly authorizeTask?: boolean;
  readonly showAuthorization: (text: string) => void;
  readonly supervisor?: ProcessSupervisor;
  readonly declarativeProcesses?: boolean;
}

function adapt(session: PluginCliSession): ReplSession & { close(): Promise<void> } {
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
    ...(session.enqueue === undefined ? {} : { enqueue: session.enqueue.bind(session) }),
    async beginTurn(spec) {
      const pair = createInProcessTransportPair();
      return {
        client: pair.client,
        finished: serveRun({
          server: pair.server,
          runId: spec.runId,
          body: (channel) => session.beginTurn(spec, channel),
        }),
      };
    },
    renew: () => session.renew(),
    useModel: (model) => session.useModel(model),
    listWorkspaces: () => session.listWorkspaces(),
    useWorkspace: (workspace) => session.useWorkspace(workspace),
    dispose: () => session.dispose(),
    close: async () => {
      await session.dispose();
    },
  };
}

export async function openExternalSession(options: Options) {
  const context = openProcess({
    home: resolveHome(options.env, { homedir: options.homedir }),
    env: options.env,
    homedir: options.homedir,
  });
  const settings = await resolveSettings(context, options.env);
  const restored =
    options.sessionId === undefined
      ? undefined
      : await readExternalBinding(context.docs, options.sessionId, {
          userId: settings.userId,
          workspaceId: settings.workspaceId,
        });
  const profileId = options.agent ?? restored?.agent;
  const profile =
    profileId === undefined
      ? undefined
      : (await readExternalConfig(context.docs)).profiles.find((item) => item.id === profileId);
  const processPlatform =
    options.declarativeProcesses === true && profile !== undefined
      ? await createExternalProcessPlatformFixture(context, options.env, profile.command)
      : undefined;
  const commandContext: PluginCliCommandContext = {
    argv: [],
    io: { out() {}, err: options.showAuthorization },
    env: options.env,
    runtime: context,
    userId: settings.userId,
    workspaceId: settings.workspaceId,
    now: Date.now,
    isProcessAlive: () => true,
    ...(processPlatform === undefined ? {} : { processRuns: processPlatform.runs }),
  };
  const args: ExternalLegacyRunArgs = {
    prompt: undefined,
    promptFile: undefined,
    json: false,
    interactive: undefined,
    maxTurns: undefined,
    sessionId: options.sessionId,
    agent: options.agent,
    project: options.project,
    authorizeTask: options.authorizeTask ?? false,
    processSupervisor: options.supervisor,
  };
  try {
    const session = adapt(await createExternalLegacySession(commandContext, args));
    const close = session.close;
    return {
      ...session,
      close: async () => {
        await close();
        await processPlatform?.close();
        context.dispose();
      },
    };
  } catch (error) {
    await processPlatform?.close();
    context.dispose();
    throw error;
  }
}
