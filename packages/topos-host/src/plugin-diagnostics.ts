import type {
  KernelPluginRegistrar,
  PluginDiagnosticSessionRef,
  PluginDiagnosticTarget,
  PluginProcessContext,
} from '@topos/core';

export interface HostPluginArchive {
  readonly plugins: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly sessionRefs: readonly PluginDiagnosticSessionRef[];
  readonly missingResources: Readonly<Record<string, readonly string[]>>;
  readonly resourceCount: number;
}

export function createPluginDiagnostics(
  registrar: Pick<KernelPluginRegistrar, 'diagnostics'>,
  context: PluginProcessContext,
): {
  diagnosticTargets(
    sessions: readonly PluginDiagnosticSessionRef[],
  ): Promise<readonly PluginDiagnosticTarget[]>;
  diagnosticArchive(
    selection: Readonly<Record<string, readonly string[]>> | undefined,
    sessions: readonly PluginDiagnosticSessionRef[],
  ): Promise<HostPluginArchive>;
} {
  return {
    async diagnosticTargets(sessions) {
      const rows: PluginDiagnosticTarget[] = [];
      for (const { pluginId, contribution } of registrar.diagnostics) {
        const resources = (await contribution.targets?.(context, sessions)) ?? [];
        rows.push(...resources.map((resource) => ({ ...resource, owner: pluginId })));
      }
      return rows;
    },
    async diagnosticArchive(selection, sessions) {
      const plugins: Record<string, Record<string, unknown>> = Object.create(null);
      const missingResources: Record<string, readonly string[]> = Object.create(null);
      const sessionRefs: PluginDiagnosticSessionRef[] = [];
      let resourceCount = 0;
      for (const { pluginId, contribution } of registrar.diagnostics) {
        if (selection !== undefined && !Object.hasOwn(selection, pluginId)) {
          continue;
        }
        if (contribution.archive === undefined) {
          continue;
        }
        const result = await contribution.archive(context, {
          resourceIds: selection?.[pluginId],
          sessions,
        });
        (plugins[pluginId] ??= Object.create(null))[contribution.id] = result.data;
        resourceCount += result.resourceCount;
        sessionRefs.push(...(result.sessionRefs ?? []));
        missingResources[pluginId] = [
          ...(missingResources[pluginId] ?? []),
          ...(result.missingResourceIds ?? []),
        ];
      }
      return { plugins, sessionRefs, missingResources, resourceCount };
    },
  };
}
