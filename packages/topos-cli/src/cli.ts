/**
 * 进程入口。
 *
 * 它只做三件事：解析 argv、分派、把退出码交回去。**不 `process.exit`**——
 * 返回码而不是退出，这样它在测试里跑得动；真正的退出发生在 `bin/topos.mjs`。
 *
 * 解析与分派刻意分成两步：`parseArgs` 是纯函数，"这串参数意味着什么"因此可以
 * 被完整单测；分派才碰环境、文件与网络。参数错误在第一步就落定，
 * 于是「码 2 表示未发起任何模型调用」这句话是**结构性**成立的，不靠自觉。
 */
import os from 'node:os';
import path from 'node:path';

import { createProcessContext } from '@topos/core';
import {
  dispatchLegacyPluginCliCompatibility,
  migrationBlocksOf,
  runPluginMigrations,
  startFilesystemPluginRuntimeHost,
  type PluginContributionRegistry,
} from '@topos/plugin-runtime';

import { dispatch, type DispatchDeps, USAGE } from './commands/dispatch.js';
import { parseArgs } from './commands/args.js';
import { dispatchPluginCliCommand, pluginCommandUsage } from './commands/plugin-command.js';
import { openProcess } from './commands/runtime.js';
import { resolveHome, resolveSettings } from './commands/settings.js';
import { EXIT_CODES } from './exit-codes.js';
import { CLI_VERSION } from './version.js';
import { cliPluginEnabled } from './commands/plugin-enabled-policy.js';
import { enabledCliPluginIds } from './commands/plugin-enabled-policy.js';
import {
  captureCliPluginGeneration,
  type CliPluginGeneration,
} from './commands/plugin-generation.js';
import { createLegacyPluginSessionHost } from './commands/legacy-session-host.js';
import type { EnvTable } from './commands/config.js';
import { createCliProcessPlatform } from './commands/cli-process-platform.js';

export interface CliIo {
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}

export interface CliDeps extends Omit<DispatchDeps, 'io' | 'env'> {
  readonly env?: Readonly<Record<string, string | undefined>>;
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function runtimeEnvironment(
  env: EnvTable,
  plugins: Awaited<ReturnType<typeof startFilesystemPluginRuntimeHost>>,
): EnvTable {
  const disabledEnvironmentKeys = plugins.catalog.flatMap((entry) => {
    const key = entry.manifest.capability.environmentKey;
    const runnable = entry.state === 'active' || entry.state === 'degraded';
    return key === undefined || runnable ? [] : [key];
  });
  if (disabledEnvironmentKeys.length === 0) {
    return env;
  }
  return Object.freeze({
    ...env,
    ...Object.fromEntries(disabledEnvironmentKeys.map((key) => [key, '0'])),
  });
}

async function runPluginCommand(
  argv: readonly string[],
  io: CliIo,
  env: Readonly<Record<string, string | undefined>>,
  home: string,
  generation: CliPluginGeneration,
  catalog: Awaited<ReturnType<typeof startFilesystemPluginRuntimeHost>>['catalog'],
  deps: CliDeps,
): Promise<number | undefined> {
  const name = argv[0];
  if (name === undefined || !generation.promptCommands.cli.commands.has(name)) {
    return undefined;
  }
  const runtime = openProcess({
    home,
    env,
    ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
  });
  const processPlatform = createCliProcessPlatform({ runtime, catalog, environment: env });
  try {
    const settings = await resolveSettings(
      runtime,
      env,
      deps.homedir === undefined ? undefined : { homedir: deps.homedir },
    );
    return await dispatchPluginCliCommand(
      argv,
      generation,
      {
        io,
        env,
        runtime,
        userId: settings.userId,
        workspaceId: settings.workspaceId,
        now: deps.now ?? Date.now,
        isProcessAlive: processAlive,
        ...(deps.isTty === undefined ? {} : { isTty: deps.isTty }),
        ...(deps.readStdin === undefined ? {} : { readStdin: deps.readStdin }),
        ...(deps.readSecret === undefined ? {} : { readSecret: deps.readSecret }),
      },
      { processAccessProvider: processPlatform.provider },
    );
  } finally {
    await processPlatform.close();
    runtime.dispose();
  }
}

export async function runLegacyCompatibility(
  argv: readonly string[],
  io: CliIo,
  env: Readonly<Record<string, string | undefined>>,
  home: string,
  registry: PluginContributionRegistry,
  deps: CliDeps,
  catalog: readonly Awaited<
    ReturnType<typeof startFilesystemPluginRuntimeHost>
  >['catalog'][number][] = [],
): Promise<number | undefined> {
  const runtime = openProcess({
    home,
    env,
    ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
  });
  const owner = legacyProcessOwner(argv, registry);
  const processPlatform = createCliProcessPlatform({ runtime, catalog, environment: env });
  try {
    const settings = await resolveSettings(
      runtime,
      env,
      deps.homedir === undefined ? undefined : { homedir: deps.homedir },
    );
    return await dispatchLegacyPluginCliCompatibility(
      argv,
      registry,
      {
        io,
        env,
        runtime,
        userId: settings.userId,
        workspaceId: settings.workspaceId,
        now: deps.now ?? Date.now,
        isProcessAlive: processAlive,
        ...(owner === undefined ? {} : { processRuns: processPlatform.runs(owner) }),
        sessionHost: createLegacyPluginSessionHost({
          io,
          env,
          ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
          ...(deps.isTty === undefined ? {} : { isTty: deps.isTty }),
          ...(deps.mount === undefined ? {} : { mount: deps.mount }),
          ...(deps.now === undefined ? {} : { now: deps.now }),
          ...(deps.repl === undefined ? {} : { repl: deps.repl }),
        }),
        ...(deps.isTty === undefined ? {} : { isTty: deps.isTty }),
        ...(deps.readStdin === undefined ? {} : { readStdin: deps.readStdin }),
        ...(deps.readSecret === undefined ? {} : { readSecret: deps.readSecret }),
      },
      CLI_VERSION,
    );
  } finally {
    await processPlatform.close();
    runtime.dispose();
  }
}

function legacyProcessOwner(argv: readonly string[], registry: PluginContributionRegistry) {
  const command = argv[0];
  const declared = new Set(
    registry
      .manifests()
      .filter((manifest) =>
        manifest.declares.legacyCliCompatibilities?.some((item) => item.command === command),
      )
      .map((manifest) => `${manifest.id}\0${manifest.version}`),
  );
  const owners = registry
    .list('legacy-cli-compatibility')
    .map((record) => record.plugin)
    .filter(
      (plugin) =>
        declared.has(`${plugin.id}\0${plugin.version}`) &&
        registry.generationState(plugin) === 'active',
    );
  const unique = [...new Map(owners.map((plugin) => [JSON.stringify(plugin), plugin])).values()];
  return unique.length === 1 ? unique[0] : undefined;
}

/** 跑一次命令行。**返回退出码而不是调用 process.exit**，这样它是可测的。 */
export async function runCli(
  argv: readonly string[],
  io: CliIo,
  deps: CliDeps = {},
): Promise<number> {
  const { env, ...rest } = deps;
  const resolvedEnv = env ?? process.env;
  try {
    const bootstrapDeps = rest.homedir === undefined ? undefined : { homedir: rest.homedir };
    const home =
      resolveHome(resolvedEnv, bootstrapDeps) ?? path.join(rest.homedir ?? os.homedir(), '.topos');
    const catalogRoot = resolvedEnv.TOPOS_PLUGIN_CATALOG_ROOT?.trim();
    const plugins = await startFilesystemPluginRuntimeHost({
      ...(catalogRoot === undefined || catalogRoot === '' ? {} : { bundledRoot: catalogRoot }),
      installedRoot: path.join(home, 'plugins'),
      enabled: (manifest) => cliPluginEnabled(manifest, resolvedEnv),
      beforeActivation: async (catalog) => {
        const migrationContext = createProcessContext({ home });
        try {
          return migrationBlocksOf(await runPluginMigrations(migrationContext.docs, catalog));
        } finally {
          migrationContext.dispose();
        }
      },
    });
    try {
      const runEnv = runtimeEnvironment(resolvedEnv, plugins);
      const legacyExit = await runLegacyCompatibility(
        argv,
        io,
        runEnv,
        home,
        plugins.registry,
        rest,
        plugins.catalog,
      );
      if (legacyExit !== undefined) {
        return legacyExit;
      }
      const pluginGeneration = captureCliPluginGeneration(
        plugins.registry,
        enabledCliPluginIds(plugins.registry, runEnv),
      );
      const pluginExit = await runPluginCommand(
        argv,
        io,
        runEnv,
        home,
        pluginGeneration,
        plugins.catalog,
        rest,
      );
      if (pluginExit !== undefined) {
        return pluginExit;
      }
      return await dispatch(parseArgs(argv), {
        io,
        env: runEnv,
        pluginContributions: plugins.registry,
        pluginGeneration,
        pluginCatalog: plugins.catalog,
        usage: pluginCommandUsage(USAGE, pluginGeneration),
        ...rest,
      });
    } finally {
      await plugins.revoke();
    }
  } catch (error: unknown) {
    // 谁都没接住的异常：如实报一次运行错误，**绝不报 0**。
    io.err(error instanceof Error ? error.message : String(error));
    return EXIT_CODES.ERROR;
  }
}
