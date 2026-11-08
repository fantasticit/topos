export const PLUGIN_ACTIVATION_ROLLBACK_FAILED = 'PLUGIN_ACTIVATION_ROLLBACK_FAILED';

export class PluginActivationRollbackError extends AggregateError {
  readonly code = PLUGIN_ACTIVATION_ROLLBACK_FAILED;

  constructor(errors: readonly unknown[], message: string, cause: unknown) {
    super(errors, message, { cause });
    this.name = 'PluginActivationRollbackError';
  }
}

export class PluginReenableBlockedError extends Error {
  readonly code = 'PLUGIN_REENABLE_BLOCKED_BY_LEAKS';

  constructor(pluginId: string) {
    super(`插件 ${pluginId} 的上一 generation 未完成回收；当前进程拒绝重新启用。`);
    this.name = 'PluginReenableBlockedError';
  }
}

export class LocalPluginCleanupError extends Error {
  constructor(
    readonly pluginId: string,
    cause: unknown,
  ) {
    super(activationFailureReason(cause), { cause });
    this.name = 'LocalPluginCleanupError';
  }
}

/** 启停可以同时影响多个插件；只检查本次操作收集到的错误。 */
export function localPluginCleanupIds(error: unknown): readonly string[] {
  if (error instanceof LocalPluginCleanupError) {
    return [error.pluginId];
  }
  return error instanceof AggregateError
    ? [...new Set(error.errors.flatMap(localPluginCleanupIds))]
    : [];
}

export function activationFailureHasLeaks(error: unknown): boolean {
  return error instanceof PluginActivationRollbackError;
}

export function activationFailureReason(error: unknown): string {
  if (error instanceof AggregateError) {
    const reasons = error.errors.map(activationFailureReason).filter((reason) => reason.length > 0);
    if (reasons.length > 0) {
      return reasons.join('；');
    }
  }
  return error instanceof Error ? error.message : String(error);
}
