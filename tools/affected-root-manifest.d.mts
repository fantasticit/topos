import type { PushUpdate } from './affected-tests.mjs';

export const ROOT_MANIFEST: string;
export const ROOT_SCRIPTS_SCOPE: string;
export function onlyRootScriptsChanged(before: unknown, after: unknown): boolean;
export function scopeRootManifest(
  files: readonly string[],
  pairs: readonly { readonly before: string | null; readonly after: string | null }[],
): string[];
export function scopeRootManifestForPush(
  files: readonly string[],
  updates: readonly PushUpdate[],
  repoRoot: string,
  remoteName: string,
): string[];
