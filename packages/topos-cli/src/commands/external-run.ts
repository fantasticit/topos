import { readExternalBinding } from '@topos/plugin-external-agent';
import { openProcess } from './runtime-scopes.js';
import { resolveHome, resolveSettings } from './settings.js';
import { readConfig, capabilityEnabled, ENV_KEYS } from './config.js';
import { openExternalSession } from './external-session.js';
import {
  driveConnection,
  promptTextOf,
  replMode,
  interactiveOf,
  type RunCommandDeps,
} from './run.js';
import type { RunArgs } from './args.js';
import { EXIT_CODES } from '../exit-codes.js';

export async function tryExternalRun(
  args: RunArgs,
  deps: RunCommandDeps,
): Promise<number | undefined> {
  let external = args.agent !== undefined;
  if (!external && args.sessionId !== undefined) {
    const context = openProcess({
      home: resolveHome(deps.env, { homedir: deps.homedir }),
      homedir: deps.homedir,
      env: deps.env,
    });
    try {
      const settings = await resolveSettings(context, deps.env);
      external = (await readExternalBinding(context.docs, args.sessionId, settings)) !== undefined;
    } finally {
      context.dispose();
    }
  }
  if (!external) {
    if (args.project !== undefined || args.authorizeExternalTask === true) {
      deps.io.err('外部任务参数仅适用于 --agent 或已绑定外部引擎的会话。');
      return EXIT_CODES.USAGE;
    }
    return undefined;
  }
  if (
    !capabilityEnabled(deps.env, ENV_KEYS.work) ||
    !capabilityEnabled(deps.env, ENV_KEYS.externalAgent)
  ) {
    deps.io.err('Agent 运行时或其依赖能力已停用。请启用后重试。');
    return EXIT_CODES.USAGE;
  }
  const prompt = await promptTextOf(args, deps);
  if ((prompt === undefined || prompt.trim() === '') && args.authorizeExternalTask === true) {
    deps.io.err('--authorize-external-task 必须与本次明确的任务内容一起使用，不能预授权持续会话。');
    return EXIT_CODES.USAGE;
  }
  const session = await openExternalSession({
    env: deps.env,
    homedir: deps.homedir,
    sessionId: args.sessionId,
    agent: args.agent,
    project: args.project,
    authorizeTask: args.authorizeExternalTask,
    showAuthorization: deps.io.err,
    supervisor: deps.externalSupervisor,
  });
  try {
    if (prompt === undefined || prompt.trim() === '') {
      if (!interactiveOf(args, deps)) {
        deps.io.err('请提供任务内容，或使用交互终端创建持续会话。');
        return EXIT_CODES.USAGE;
      }
      return await replMode(
        args,
        { ...deps, repl: { ...deps.repl, openSession: async () => session } },
        readConfig(deps.env),
      );
    }
    const runId = `external-${Date.now()}`;
    deps.io.err(`外部会话：${session.sessionId}`);
    return await driveConnection(
      args,
      deps,
      await session.beginTurn({ runId, prompt, maxTurns: undefined }),
      runId,
    );
  } finally {
    await session.close();
  }
}
