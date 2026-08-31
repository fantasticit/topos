import { readSystemConfig, writeSystemConfig } from '@topos/core';
import { readDesktopConfig, writeDesktopConfig } from './desktop-config.js';
import type { ToposHost } from './host.js';

const WRITES = new WeakMap<ToposHost, Promise<void>>();

function recordOf(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

export async function pluginConfiguration(host: ToposHost, namespace: string) {
  await WRITES.get(host);
  if (namespace === 'desktop') {
    return { ...readDesktopConfig(host.process.home) };
  }
  if (namespace === 'environment') {
    return host.env;
  }
  return recordOf((await readSystemConfig(host.process.docs)).extensions?.[namespace]);
}

export async function updatePluginConfiguration(
  host: ToposHost,
  namespace: string,
  patch: Readonly<Record<string, unknown>>,
): Promise<void> {
  if (namespace.length === 0 || namespace === 'environment') {
    throw new TypeError('该配置命名空间不可写。');
  }
  const pending = (WRITES.get(host) ?? Promise.resolve())
    .catch(() => {})
    .then(async () => {
      if (namespace === 'desktop') {
        writeDesktopConfig(host.process.home, patch);
        return;
      }
      const config = await readSystemConfig(host.process.docs);
      await writeSystemConfig(host.process.docs, {
        ...config,
        extensions: {
          ...config.extensions,
          [namespace]: {
            ...recordOf(config.extensions?.[namespace]),
            ...patch,
          },
        },
      });
    });
  WRITES.set(host, pending);
  try {
    await pending;
    host.emitConfiguration(namespace);
  } finally {
    if (WRITES.get(host) === pending) {
      WRITES.delete(host);
    }
  }
}
