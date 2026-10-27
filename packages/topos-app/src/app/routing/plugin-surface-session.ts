import { detectPlatform } from '@/platform/desktop/window-chrome.js';

export interface SurfaceSession {
  readonly path: string;
  readonly nonce: string;
  readonly sessionToken: string;
  readonly expiresAt?: number;
  readonly generation: number;
  readonly execution: 'embedded' | 'isolated';
  readonly exportName?: string | undefined;
}

export function surfaceSessionOf(value: unknown): SurfaceSession | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const row = value as Record<string, unknown>;
  return typeof row.path === 'string' &&
    typeof row.nonce === 'string' &&
    typeof row.sessionToken === 'string' &&
    (row.expiresAt === undefined ||
      (typeof row.expiresAt === 'number' && Number.isFinite(row.expiresAt))) &&
    typeof row.generation === 'number' &&
    (row.execution === undefined || row.execution === 'embedded' || row.execution === 'isolated') &&
    (row.exportName === undefined || typeof row.exportName === 'string') &&
    (row.execution !== 'embedded' || typeof row.exportName === 'string')
    ? {
        path: row.path,
        nonce: row.nonce,
        sessionToken: row.sessionToken,
        ...(typeof row.expiresAt === 'number' ? { expiresAt: row.expiresAt } : {}),
        generation: row.generation,
        execution: row.execution === 'embedded' ? 'embedded' : 'isolated',
        ...(typeof row.exportName === 'string' ? { exportName: row.exportName } : {}),
      }
    : null;
}

export function pluginSurfaceUrl(
  previewOrigin: string | undefined,
  path: string,
  execution: 'embedded' | 'isolated' = 'isolated',
): string | null {
  if (execution === 'embedded' && '__TAURI_INTERNALS__' in globalThis) {
    const origin =
      detectPlatform(navigator.userAgent) === 'windows'
        ? 'http://topos-plugin.localhost'
        : 'topos-plugin://localhost';
    return `${origin}${path}`;
  }
  if (previewOrigin === undefined) {
    return null;
  }
  try {
    return new URL(path, previewOrigin).toString();
  } catch {
    return null;
  }
}
