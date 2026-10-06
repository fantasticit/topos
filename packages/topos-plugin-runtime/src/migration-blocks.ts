import type { PluginPreActivationBlock } from './host-runtime.js';
import type { PluginMigrationReport } from './migration-coordinator.js';

export function migrationBlocksOf(
  reports: readonly PluginMigrationReport[],
): readonly PluginPreActivationBlock[] {
  return reports.flatMap((report) =>
    report.state === 'pending' || report.state === 'failed'
      ? [
          {
            pluginId: report.pluginId,
            state:
              report.state === 'pending' ? ('migration-pending' as const) : ('failed' as const),
            code: report.code ?? 'MIGRATION_FAILED',
            reason: report.reason ?? '插件迁移未完成。',
          },
        ]
      : [],
  );
}
