import type { AgentConfig } from '@topos/core';

type RunConfig = Readonly<Partial<AgentConfig>>;
type ScalarKey = 'bashTool' | 'platform' | 'shellDialect';

const SCALAR_KEYS: readonly ScalarKey[] = ['bashTool', 'platform', 'shellDialect'];

export class PluginRunPlatformConfigMutationError extends Error {
  readonly code = 'PLUGIN_RUN_PLATFORM_CONFIG_MUTATION';

  constructor(
    readonly pluginId: string,
    readonly fields: readonly string[],
  ) {
    super(
      `PLUGIN_RUN_PLATFORM_CONFIG_MUTATION：插件 ${pluginId} 改写了平台执行配置字段 ${fields.join(', ')}。`,
    );
    this.name = 'PluginRunPlatformConfigMutationError';
  }
}

function sameEnvironment(
  left: Readonly<Record<string, string>> | undefined,
  right: Readonly<Record<string, string>> | undefined,
): boolean {
  const leftEntries = Object.entries(left ?? {}).sort(([a], [b]) => a.localeCompare(b));
  const rightEntries = Object.entries(right ?? {}).sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify(leftEntries) === JSON.stringify(rightEntries);
}

function sameShell(left: readonly string[] | undefined, right: readonly string[] | undefined) {
  return (
    left === right ||
    (left !== undefined &&
      right !== undefined &&
      left.length === right.length &&
      left.every((value, index) => value === right[index]))
  );
}

function changedFields(trusted: RunConfig, candidate: RunConfig): readonly string[] {
  const platformOf = (config: RunConfig): string => config.platform ?? process.platform;
  const scalarValue = (config: RunConfig, key: ScalarKey): unknown => {
    if (key === 'bashTool') {
      return config.bashTool ?? true;
    }
    if (key === 'platform') {
      return platformOf(config);
    }
    return config.shellDialect ?? (platformOf(config) === 'win32' ? 'powershell' : 'bash');
  };
  const changed: string[] = SCALAR_KEYS.filter(
    (key) => !Object.is(scalarValue(trusted, key), scalarValue(candidate, key)),
  );
  if (!sameEnvironment(trusted.env, candidate.env)) {
    changed.push('env');
  }
  if (!sameShell(trusted.shell, candidate.shell)) {
    changed.push('shell');
  }
  return changed;
}

function freezeCandidateContainers(config: RunConfig): void {
  if (config.env !== undefined) {
    Object.freeze(config.env);
  }
  if (config.shell !== undefined) {
    Object.freeze(config.shell);
  }
}

/** 平台先复制并冻结敏感执行配置；插件只能读取，不能保留可变的宿主引用。 */
export function trustedRunConfig(config: RunConfig): RunConfig {
  return Object.freeze({
    ...config,
    ...(config.env === undefined ? {} : { env: Object.freeze({ ...config.env }) }),
    ...(config.shell === undefined ? {} : { shell: Object.freeze([...config.shell]) }),
  });
}

/** 附件可等价复制平台字段，但下一个附件只会收到平台持有的可信冻结引用。 */
export function restoreTrustedRunConfig(
  trusted: RunConfig,
  candidate: RunConfig,
  pluginId: string,
): RunConfig {
  const changed = changedFields(trusted, candidate);
  if (changed.length > 0) {
    throw new PluginRunPlatformConfigMutationError(pluginId, Object.freeze(changed));
  }
  freezeCandidateContainers(candidate);
  const unprotected = { ...candidate } as Partial<AgentConfig>;
  for (const key of ['env', 'shell', 'bashTool', 'platform', 'shellDialect'] as const) {
    delete unprotected[key];
  }
  return Object.freeze({
    ...unprotected,
    ...(Object.hasOwn(trusted, 'env') ? { env: trusted.env } : {}),
    ...(Object.hasOwn(trusted, 'shell') ? { shell: trusted.shell } : {}),
    ...(Object.hasOwn(trusted, 'bashTool') ? { bashTool: trusted.bashTool } : {}),
    ...(Object.hasOwn(trusted, 'platform') ? { platform: trusted.platform } : {}),
    ...(Object.hasOwn(trusted, 'shellDialect') ? { shellDialect: trusted.shellDialect } : {}),
  });
}
