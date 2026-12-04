import { isAbsolute } from 'node:path';

import {
  parseProcessPermissionsV1,
  type ProcessExecutableBindingV1,
  type ProcessSha256Digest,
} from '@topos/plugin-contract';
import { createNodeProcessSupervisor } from '@topos/plugin-node-api/node';
import type { ProcessDeploymentCeilingV1 } from '@topos/plugin-node-api/node';
import type { PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';

import type { HostProcessPolicyOptions } from './host-process-policy-wire.js';

function objectOf(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError(`${name} 必须是对象。`);
  }
  return value as Record<string, unknown>;
}

function rejectUnknown(
  value: Readonly<Record<string, unknown>>,
  allowed: readonly string[],
  name: string,
): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    throw new TypeError(`${name} 含未知字段：${unknown.join('、')}。`);
  }
}

function textOf(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '' || value.includes('\0')) {
    throw new TypeError(`${name} 必须是不含 NUL 的非空字符串。`);
  }
  return value;
}

function processCeilingOf(entry: PluginRuntimeCatalogEntry) {
  const value = entry.nativeCapabilityPolicies?.process;
  if (value === undefined) {
    return [];
  }
  const raw = objectOf(value, `${entry.manifest.id}.processPolicy`);
  rejectUnknown(raw, ['version', 'executables'], `${entry.manifest.id}.processPolicy`);
  if (raw.version !== 1 || !Array.isArray(raw.executables)) {
    throw new TypeError(`${entry.manifest.id}.processPolicy 必须是 process ceiling v1。`);
  }
  if (!/^sha256:[a-f0-9]{64}$/u.test(entry.digest)) {
    throw new TypeError(`${entry.manifest.id} 的 catalog digest 不是 sha256。`);
  }
  return raw.executables.map((value, index) => {
    const name = `${entry.manifest.id}.processPolicy.executables[${String(index)}]`;
    const executable = objectOf(value, name);
    rejectUnknown(
      executable,
      ['requestId', 'executableId', 'source', 'binding', 'permissions'],
      name,
    );
    if (executable.source !== 'packaged' && executable.source !== 'system') {
      throw new TypeError(`${name}.source 必须是 packaged 或 system。`);
    }
    // 发行方放行入口绑定：只对 system 程序有意义，取值与清单同一组。
    if (
      executable.binding !== undefined &&
      (executable.source !== 'system' ||
        (executable.binding !== 'content' && executable.binding !== 'entry'))
    ) {
      throw new TypeError(`${name}.binding 只能用于 system 程序，取值为 content 或 entry。`);
    }
    return Object.freeze({
      plugin: Object.freeze({
        id: entry.manifest.id,
        packageDigest: entry.digest as ProcessSha256Digest,
      }),
      requestId: textOf(executable.requestId, `${name}.requestId`),
      executableId: textOf(executable.executableId, `${name}.executableId`),
      source: executable.source,
      ...(executable.binding === undefined
        ? {}
        : { binding: executable.binding as ProcessExecutableBindingV1 }),
      permissions: parseProcessPermissionsV1(executable.permissions, `${name}.permissions`),
    });
  });
}

export function processDeploymentCeilingOf(
  catalog: readonly PluginRuntimeCatalogEntry[],
): ProcessDeploymentCeilingV1 {
  const catalogIdentities = catalog.map((entry) => `${entry.manifest.id}\0${entry.digest}`);
  if (new Set(catalogIdentities).size !== catalogIdentities.length) {
    throw new TypeError('process deployment catalog identity 重复，已 fail-closed。');
  }
  const executables = catalog.flatMap(processCeilingOf);
  const ceilingIdentities = executables.map(
    (entry) =>
      `${entry.plugin.id}\0${entry.plugin.packageDigest}\0${entry.requestId}\0${entry.executableId}\0${entry.source}`,
  );
  if (new Set(ceilingIdentities).size !== ceilingIdentities.length) {
    throw new TypeError('process ceiling 重复，已 fail-closed。');
  }
  return Object.freeze({
    version: 1,
    executables: Object.freeze(executables),
  });
}

/** Desktop local-host 随发行物提供的只读 process ceiling 与通用 Node backend。 */
export function createLocalProcessPolicy(
  catalog: readonly PluginRuntimeCatalogEntry[],
): HostProcessPolicyOptions {
  const supervisor = createNodeProcessSupervisor({
    async resolveProgram(command) {
      if (!isAbsolute(command)) {
        throw new Error('process broker 必须向 backend 交付 canonical absolute path。');
      }
      return command;
    },
  });
  return {
    deployment: processDeploymentCeilingOf(catalog),
    backend: {
      launch: (_authorized, launch) => supervisor.launch(launch),
      dispose: () => supervisor.dispose(),
    },
  };
}
