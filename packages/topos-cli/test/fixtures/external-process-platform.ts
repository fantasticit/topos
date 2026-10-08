import { createHash } from 'node:crypto';
import { access, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';

import type { ProcessContext } from '@topos/core';
import type { ToposPluginManifest } from '@topos/plugin-contract';
import type { PluginIdentity } from '@topos/plugin-node-api';
import {
  createProcessGrantLedger,
  type ProcessDeploymentCeilingV1,
  type ProcessExecutableGrantDraftV1,
} from '@topos/plugin-node-api/node';

import { createCliProcessPlatform } from '@cli/commands/cli-process-platform.js';

const plugin: PluginIdentity = {
  id: '@topos/plugin-external-agent',
  version: '0.0.1',
  generation: 1,
};
const packageDigest = `sha256:${'a'.repeat(64)}` as const;
const envKeys = [
  'APPDATA',
  'COLORTERM',
  'ComSpec',
  'HOME',
  'LANG',
  'LC_ALL',
  'LOCALAPPDATA',
  'LOGNAME',
  'PATH',
  'PATHEXT',
  'SHELL',
  'SystemRoot',
  'TEMP',
  'TERM',
  'TMP',
  'TMPDIR',
  'USER',
  'USERPROFILE',
  'XDG_CACHE_HOME',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
];
const common = {
  env: { inheritKeys: envKeys, literalKeys: [], secretSlots: [] },
  cwd: { kinds: ['workspace'] },
  gui: false,
  signals: ['terminate'],
  readyDeadlineMs: 30_000,
  health: 'process',
  restart: { maxAttempts: 0, windowMs: 60_000 },
} as const;
const gitPermissions = {
  ...common,
  args: { fixedPrefixes: [['rev-parse']], allowTrailing: true, maxCount: 8, maxBytes: 512 },
  network: false,
} as const;
const codexPermissions = {
  ...common,
  args: { fixedPrefixes: [['app-server']], allowTrailing: false, maxCount: 1, maxBytes: 64 },
  network: true,
} as const;

async function executableOnPath(command: string, pathValue: string | undefined): Promise<string> {
  if (path.isAbsolute(command)) {
    return realpath(command);
  }
  for (const directory of (pathValue ?? '').split(path.delimiter)) {
    const candidate = path.join(directory, command);
    try {
      await access(candidate);
      return realpath(candidate);
    } catch {
      // 继续查找下一个 PATH 目录。
    }
  }
  throw new Error(`测试发行策略找不到 executable：${command}`);
}

async function digest(file: string) {
  return `sha256:${createHash('sha256')
    .update(await readFile(file))
    .digest('hex')}` as const;
}

export async function createExternalProcessPlatformFixture(
  runtime: ProcessContext,
  environment: Readonly<Record<string, string | undefined>>,
  command: string,
) {
  const git = await executableOnPath('git', environment.PATH);
  const agent = await executableOnPath(command, environment.PATH);
  const manifest = {
    id: plugin.id,
    version: plugin.version,
    protocol: { major: 1, minor: 2 },
    runtime: {
      entry: './dist/plugin.js',
      nativeCapabilities: [
        {
          id: 'process',
          version: 1,
          requestId: 'external-task-runtime',
          executables: [
            { id: 'git', source: 'system', commandNames: ['git'], permissions: gitPermissions },
            {
              id: 'codex',
              source: 'system',
              commandNames: ['codex'],
              userSelected: true,
              permissions: codexPermissions,
            },
          ],
        },
      ],
    },
    capability: {
      key: 'external-agent',
      title: 'Fixture',
      description: 'Fixture',
      defaultEnabled: true,
      dependencies: [],
      requires: [],
      modelSlots: [],
    },
    declares: {
      tools: [],
      promptSections: [],
      interceptors: [],
      executors: [],
      backgroundServices: [],
      settingsNamespaces: [],
      controls: [],
      surfaces: [],
    },
  } as unknown as ToposPluginManifest;
  const catalog = {
    manifest,
    source: 'bundled' as const,
    packageRoot: runtime.home,
    digest: packageDigest,
    nativeCapabilities: ['process'],
    state: 'active' as const,
  };
  const deployment: ProcessDeploymentCeilingV1 = {
    version: 1,
    executables: [
      {
        plugin: { id: plugin.id, packageDigest },
        requestId: 'external-task-runtime',
        executableId: 'git',
        source: 'system',
        permissions: gitPermissions,
      },
      {
        plugin: { id: plugin.id, packageDigest },
        requestId: 'external-task-runtime',
        executableId: 'codex',
        source: 'system',
        permissions: codexPermissions,
      },
    ],
  };
  const drafts: readonly ProcessExecutableGrantDraftV1[] = [
    {
      version: 1,
      plugin: { id: plugin.id, packageDigest },
      capability: 'process',
      requestId: 'external-task-runtime',
      executableId: 'git',
      executable: { source: 'system', path: git, sha256: await digest(git) },
      permissions: gitPermissions,
    },
    {
      version: 1,
      plugin: { id: plugin.id, packageDigest },
      capability: 'process',
      requestId: 'external-task-runtime',
      executableId: 'codex',
      executable: { source: 'system', path: agent, sha256: await digest(agent) },
      permissions: codexPermissions,
    },
  ];
  const ledger = createProcessGrantLedger(runtime.docs);
  let revision = 0;
  for (const draft of drafts) {
    if (await ledger.find(draft)) {
      revision += 1;
      continue;
    }
    await ledger.issue(draft, revision);
    revision += 1;
  }
  const platform = createCliProcessPlatform({
    runtime,
    catalog: [catalog],
    environment,
    deployment,
  });
  return Object.freeze({ runs: platform.runs(plugin), close: platform.close });
}
