import { collectComponentVersions, collectLicenseEntries } from '@topos/plugin-runtime';
import type { PluginLicenseEntry, PluginComponentVersion } from '@topos/plugin-node-api';
import type { ToposHost } from '../host.js';
import { pluginCatalogOf } from '../plugin-catalog-rpc.js';
import { HOST_VERSION } from '../version.js';
import { externalAvailability } from '../external-drafts.js';

export interface AboutAccess {
  applicationVersion(): Promise<string>;
  /** 由发行资源 owner 读取实际随包清单，校验相对路径及总量后交付。 */
  licenses(): Promise<readonly PluginLicenseEntry[]>;
}
const accesses = new WeakMap<ToposHost, AboutAccess>();
export function installAboutAccess(host: ToposHost, access: AboutAccess) {
  accesses.set(host, access);
}
export interface ComponentVersion extends PluginComponentVersion {
  readonly source: 'application' | 'host' | 'manifest' | 'probe';
  readonly observedAt: number;
}
function contextFor(host: ToposHost, signal?: AbortSignal) {
  return {
    runtime: host.process,
    userId: host.userId,
    signal: signal ?? new AbortController().signal,
  };
}
function safeText(raw: unknown, limit = 256): raw is string {
  return (
    typeof raw === 'string' &&
    raw.trim().length > 0 &&
    raw.length <= limit &&
    !Array.from(raw).some(
      (char) => char.charCodeAt(0) < 32 && ![9, 10, 13].includes(char.charCodeAt(0)),
    )
  );
}
async function applicationVersion(host: ToposHost): Promise<string | null> {
  try {
    const version = await accesses.get(host)?.applicationVersion();
    return safeText(version) ? version : null;
  } catch {
    return null;
  }
}
export async function readAbout(host: ToposHost) {
  return {
    appVersion: await applicationVersion(host),
    hostVersion: HOST_VERSION,
    platform: process.platform,
    architecture: process.arch,
    updateSource: externalAvailability(),
    anonymousReportingEnabled: false,
  };
}
export async function readComponentVersions(host: ToposHost, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const at = Date.now();
  const version = await applicationVersion(host);
  const components: ComponentVersion[] = [
    {
      key: 'application',
      title: '桌面应用',
      version,
      source: 'application',
      status: version === null ? 'missing' : 'available',
      observedAt: at,
    },
    {
      key: 'host',
      title: '后台服务',
      version: HOST_VERSION,
      source: 'host',
      status: 'available',
      observedAt: at,
    },
    {
      key: 'javascript-runtime',
      title: '脚本运行环境',
      version: process.versions.node,
      source: 'host',
      status: 'available',
      observedAt: at,
    },
    ...pluginCatalogOf(host).map((entry): ComponentVersion => ({
      key: entry.manifest.id,
      title: entry.manifest.capability.title,
      version: entry.manifest.version,
      source: 'manifest',
      status: 'available',
      observedAt: at,
    })),
  ];
  const issues: { sourceKey: string; code: string }[] = [];
  for (const batch of await collectComponentVersions(
    host.pluginContributions,
    contextFor(host, signal),
  )) {
    if (batch.issue !== undefined || !Array.isArray(batch.values)) {
      issues.push({ sourceKey: batch.sourceKey, code: 'unavailable' });
      continue;
    }
    for (const raw of batch.values.slice(0, 200)) {
      if (
        typeof raw !== 'object' ||
        raw === null ||
        !safeText(raw.key) ||
        !safeText(raw.title) ||
        !['available', 'missing', 'unreadable', 'timed-out'].includes(raw.status) ||
        (raw.version !== null && !safeText(raw.version)) ||
        (raw.status === 'available' && raw.version === null)
      ) {
        issues.push({ sourceKey: batch.sourceKey, code: 'unreadable' });
        continue;
      }
      components.push({
        key: `${batch.sourceKey}:${raw.key}`,
        title: raw.title,
        version: raw.version,
        status: raw.status,
        source: 'probe',
        observedAt: at,
      });
    }
    if (batch.values.length > 200) {
      issues.push({ sourceKey: batch.sourceKey, code: 'truncated' });
    }
  }
  return { components, issues };
}
function licenseOf(raw: unknown, prefix: string): PluginLicenseEntry | null {
  if (typeof raw !== 'object' || raw === null) {
    return null;
  }
  const item = raw as Record<string, unknown>;
  if (
    !safeText(item.key) ||
    !safeText(item.title) ||
    !safeText(item.sourceLabel) ||
    !safeText(item.text, 1024 * 1024) ||
    (item.licenseId !== undefined && !safeText(item.licenseId))
  ) {
    return null;
  }
  return {
    key: `${prefix}:${item.key}`,
    title: item.title,
    sourceLabel: item.sourceLabel,
    text: item.text,
    ...(typeof item.licenseId === 'string' ? { licenseId: item.licenseId } : {}),
  };
}
export async function readLicenses(host: ToposHost, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const batches = [
    ...(await collectLicenseEntries(host.pluginContributions, contextFor(host, signal))),
  ];
  try {
    const licenses = await accesses.get(host)?.licenses();
    batches.unshift(
      licenses === undefined
        ? { sourceKey: 'distribution', values: [], issue: 'unavailable' }
        : { sourceKey: 'distribution', values: licenses },
    );
  } catch {
    batches.unshift({ sourceKey: 'distribution', values: [], issue: 'unavailable' });
  }
  const entries: PluginLicenseEntry[] = [];
  const issues: { sourceKey: string; code: string }[] = [];
  let bytes = 0;
  for (const batch of batches) {
    if (batch.issue !== undefined || !Array.isArray(batch.values)) {
      issues.push({ sourceKey: batch.sourceKey, code: 'unavailable' });
      continue;
    }
    for (const raw of batch.values.slice(0, 200)) {
      const license = licenseOf(raw, batch.sourceKey);
      if (license === null) {
        issues.push({ sourceKey: batch.sourceKey, code: 'unreadable' });
        continue;
      }
      bytes += Buffer.byteLength(license.text);
      if (bytes > 8 * 1024 * 1024) {
        issues.push({ sourceKey: batch.sourceKey, code: 'truncated' });
        break;
      }
      entries.push(license);
    }
    if (batch.values.length > 200) {
      issues.push({ sourceKey: batch.sourceKey, code: 'truncated' });
    }
  }
  return { entries, issues };
}
