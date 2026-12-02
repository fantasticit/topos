import path from 'node:path';
import { defaultWorkspaceRoot } from '@topos/core';
import type { ToposHost } from '../host.js';
import { readStoragePreferences } from './preferences.js';
import type { StorageDirectoryKind } from './types.js';

interface DirectoryLocation {
  readonly path?: string;
  readonly source: 'custom' | 'default' | 'workspace' | 'selection';
}
/** 与新任务、工作区和导出入口共用既有默认语义，不写入虚构的偏好覆盖值。 */
export async function effectiveStorageDirectories(
  host: ToposHost,
): Promise<Record<StorageDirectoryKind, DirectoryLocation>> {
  const preferences = await readStoragePreferences(host.process.docs, host.userId);
  const workspace =
    host.selectedWorkspaceId === null
      ? undefined
      : await host.workspaceOf(host.selectedWorkspaceId);
  const defaults: Record<StorageDirectoryKind, DirectoryLocation> = {
    dialogue: {
      ...(workspace === undefined ? {} : { path: workspace.scope.root }),
      source: 'workspace',
    },
    projects: {
      path: path.dirname(defaultWorkspaceRoot(host.process.homedir, 'new-workspace')),
      source: 'default',
    },
    exports: { source: 'selection' },
  };
  for (const kind of ['dialogue', 'projects', 'exports'] as const) {
    const configured = preferences.directories[kind];
    if (configured !== undefined) {
      defaults[kind] = { path: configured, source: 'custom' };
    }
  }
  return defaults;
}
