import type { PluginMigrationPlan, ToposPluginMigrationModule } from '@topos/plugin-node-api';
import { CALENDAR_CAPABILITY_ID } from './browser.js';

export function migrate(
  input: Parameters<ToposPluginMigrationModule['migrate']>[0],
): PluginMigrationPlan {
  const source = input.sources['legacy-calendar-enablement'];
  const ids =
    typeof source === 'object' && source !== null
      ? (source as Record<string, unknown>)['/ids']
      : undefined;
  if (
    !Array.isArray(ids) ||
    !ids.every((id) => typeof id === 'string') ||
    !ids.includes('calendar')
  ) {
    return { writes: [], secretWrites: [], cleanup: [] };
  }
  return {
    writes: [
      {
        target: { locator: 'doc:capabilities/disabled.json', selector: '/ids' },
        value: [...new Set(ids.map((id) => (id === 'calendar' ? CALENDAR_CAPABILITY_ID : id)))],
      },
    ],
    secretWrites: [],
    cleanup: [],
  };
}

export default { migrate } satisfies ToposPluginMigrationModule;
