import type {
  PluginDiagnosticCollectionContext,
  PluginSafeDiagnosticContribution,
  PluginSafeDiagnosticEntry,
  PluginComponentVersion,
  PluginLicenseEntry,
} from '@topos/plugin-node-api';
import type { PluginContributionRegistry } from './contribution-registry.js';
import { capturePluginContributionGenerationSnapshot } from './contribution-generation-snapshot.js';

export interface SafeDiagnosticBatch {
  readonly sourceKey: string;
  readonly entries: readonly PluginSafeDiagnosticEntry[];
  readonly issue?: 'unavailable' | 'truncated';
}

/** 同一份不可变目录，调用前后均核对代际；停用期间完成的结果不发布。 */
async function collect<T>(
  registry: PluginContributionRegistry | undefined,
  context: PluginDiagnosticCollectionContext,
  method: 'collect' | 'components' | 'licenses',
  selectedKeys?: readonly string[],
): Promise<
  readonly { sourceKey: string; values: readonly T[]; issue?: 'unavailable' | 'truncated' }[]
> {
  const snapshot = capturePluginContributionGenerationSnapshot(registry);
  const records = snapshot.registry?.list('diagnostic') ?? [];
  const result = [];
  let remaining = context.maxReadBytes ?? 24 * 1024 * 1024;
  for (const record of records) {
    const contribution = record.value as PluginSafeDiagnosticContribution;
    const invoke = contribution?.[method];
    const sourceKey = `${record.plugin.id}:${record.id}`;
    if (selectedKeys !== undefined && !selectedKeys.includes(sourceKey)) {
      continue;
    }
    if (contribution?.offline !== true || typeof invoke !== 'function') {
      continue;
    }
    context.signal.throwIfAborted();
    const allowance = method === 'collect' ? Math.min(8 * 1024 * 1024, remaining) : undefined;
    if (allowance !== undefined) {
      if (allowance <= 0) {
        result.push({ sourceKey, values: [], issue: 'truncated' as const });
        continue;
      }
      remaining -= allowance;
    }
    try {
      snapshot.assertCurrent();
      const values = await boundedCall<readonly unknown[]>(
        (signal) =>
          invoke({
            ...context,
            signal,
            ...(allowance === undefined ? {} : { maxReadBytes: allowance }),
          }),
        context.signal,
      );
      context.signal.throwIfAborted();
      snapshot.assertCurrent();
      result.push({ sourceKey, values: values as readonly T[] });
    } catch {
      context.signal.throwIfAborted();
      result.push({ sourceKey, values: [], issue: 'unavailable' as const });
    }
  }
  return result;
}

/** 不依赖贡献方响应取消；超时后丢弃迟到结果，调用方不会无限等待。 */
async function boundedCall<T>(
  call: (signal: AbortSignal) => Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
  bounded.throwIfAborted();
  let stop!: () => void;
  const cancelled = new Promise<never>((_resolve, reject) => {
    stop = () => reject(bounded.reason);
    bounded.addEventListener('abort', stop, { once: true });
  });
  try {
    return await Promise.race([Promise.resolve().then(() => call(bounded)), cancelled]);
  } finally {
    bounded.removeEventListener('abort', stop);
  }
}

export async function collectSafeDiagnostics(
  registry: PluginContributionRegistry | undefined,
  context: PluginDiagnosticCollectionContext,
  selectedKeys?: readonly string[],
): Promise<readonly SafeDiagnosticBatch[]> {
  return (await collect<PluginSafeDiagnosticEntry>(registry, context, 'collect', selectedKeys)).map(
    ({ values, ...rest }) => ({ ...rest, entries: values }),
  );
}

export function collectComponentVersions(
  registry: PluginContributionRegistry | undefined,
  context: PluginDiagnosticCollectionContext,
) {
  return collect<PluginComponentVersion>(registry, context, 'components');
}

export function collectLicenseEntries(
  registry: PluginContributionRegistry | undefined,
  context: PluginDiagnosticCollectionContext,
) {
  return collect<PluginLicenseEntry>(registry, context, 'licenses');
}
