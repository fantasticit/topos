import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { parseToposPluginManifest, type ToposPluginManifest } from '@topos/plugin-contract';

const PACKAGES_ROOT = path.resolve(import.meta.dirname, '../../../../packages');

export interface WorkspacePluginManifestRecord {
  readonly directory: string;
  readonly manifest: ToposPluginManifest;
}

export function workspacePluginManifests(): readonly WorkspacePluginManifestRecord[] {
  return readdirSync(PACKAGES_ROOT, { withFileTypes: true }).flatMap((entry) => {
    if (!entry.isDirectory()) {
      return [];
    }
    const packageFile = path.join(PACKAGES_ROOT, entry.name, 'package.json');
    if (!existsSync(packageFile)) {
      return [];
    }
    const text = readFileSync(packageFile, 'utf8');
    const packageJson = JSON.parse(text) as Readonly<Record<string, unknown>>;
    if (typeof packageJson.toposPlugin !== 'object' || packageJson.toposPlugin === null) {
      return [];
    }
    return [{ directory: entry.name, manifest: parseToposPluginManifest(text) }];
  });
}
