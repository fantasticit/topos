import { createHash } from 'node:crypto';
import {
  capturePluginContributionGenerationSnapshot,
  collectSafeDiagnostics,
} from '@topos/plugin-runtime';
import type { ToposHost } from '../host.js';
import { HostError } from '../errors.js';
import { HOST_VERSION } from '../version.js';
import { LocalSnapshots } from '../local-snapshots.js';
import { publishLocalExport } from '../local-export.js';
import { resolveExportDestination } from '../export-destination.js';
import {
  diagnosticRunRecords,
  diagnosticSelectionOf,
  type DiagnosticSelection,
} from './selection.js';
import { safeEntryOf, type SafeDiagnosticEntry } from './safe-entry.js';
import { recordDiagnosticActivity } from './log-policy.js';

type Issue = {
  sourceKey: string;
  code: 'unavailable' | 'unreadable' | 'truncated' | 'excluded';
  omittedCount?: number;
};
interface DiagnosticSnapshot {
  readonly text: string;
  readonly sha256: string;
  readonly assertCurrent: () => void;
  readonly cancellation: AbortController;
  exported?: Promise<Awaited<ReturnType<typeof publishLocalExport>>>;
}
const stores = new WeakMap<ToposHost, LocalSnapshots<DiagnosticSnapshot>>();
function storeOf(host: ToposHost) {
  let store = stores.get(host);
  if (store === undefined) {
    store = new LocalSnapshots();
    stores.set(host, store);
  }
  return store;
}

async function runEntries(
  host: ToposHost,
  selection: DiagnosticSelection,
  signal?: AbortSignal,
): Promise<{ entries: SafeDiagnosticEntry[]; issues: Issue[] }> {
  if (selection.run === undefined) {
    return { entries: [], issues: [] };
  }
  let records;
  try {
    records = await diagnosticRunRecords(host, selection.run, signal);
  } catch (error) {
    signal?.throwIfAborted();
    const code = (error as { code?: string }).code;
    if (code === 'DIAGNOSTIC_SCOPE_REJECTED') {
      throw error;
    }
    return {
      entries: [],
      issues: [
        { sourceKey: 'run-1', code: code === 'READ_LIMIT_EXCEEDED' ? 'truncated' : 'unavailable' },
      ],
    };
  }
  const entries = records.slice(0, 4000).flatMap(({ value }) => {
    if (value.type !== 'run.settled') {
      return [];
    }
    const row = safeEntryOf(
      {
        at: value.at,
        level: value.status === 'ok' ? 'info' : 'warning',
        code: 'run-settled',
        fields: { ...value.usage, count: value.steps },
      },
      'run-1',
    );
    return row === null ? [] : [row];
  });
  return {
    entries,
    issues:
      records.length > 4000
        ? [{ sourceKey: 'run-1', code: 'truncated', omittedCount: records.length - 4000 }]
        : [],
  };
}

/** 默认不读原始日志正文、不触发自检；报告只包含经过闭集投影的结构化事实。 */
export async function prepareDiagnostics(
  host: ToposHost,
  input: DiagnosticSelection,
  signal?: AbortSignal,
) {
  const selection = diagnosticSelectionOf(input as unknown as Record<string, unknown>);
  signal?.throwIfAborted();
  const generation = capturePluginContributionGenerationSnapshot(host.pluginContributions);
  const { entries, issues } = await runEntries(host, selection, signal);
  const context = {
    runtime: host.process,
    userId: host.userId,
    maxReadBytes: (selection.run === undefined ? 24 : 16) * 1024 * 1024,
    signal: signal ?? new AbortController().signal,
    ...(selection.run === undefined
      ? {}
      : { run: selection.run, workspaceId: selection.run.workspaceId }),
  };
  const batches = await collectSafeDiagnostics(
    host.pluginContributions,
    context,
    selection.contributionKeys,
  );
  if (selection.includeRecentErrors) {
    issues.push({ sourceKey: 'host', code: 'unavailable' });
  }
  for (const [index, batch] of batches.entries()) {
    const alias = `source-${index + 1}`;
    if (batch.issue !== undefined || !Array.isArray(batch.entries)) {
      issues.push({ sourceKey: alias, code: batch.issue ?? 'unavailable' });
      continue;
    }
    let excluded = 0;
    let truncated = Math.max(0, batch.entries.length - 4000);
    for (const raw of batch.entries.slice(0, 4000)) {
      const row = safeEntryOf(raw, alias);
      if (row === null) {
        excluded += 1;
      } else if (row.at === null || row.at >= Date.now() - 2 * 86_400_000) {
        if (entries.length < 4000) {
          entries.push(row);
        } else {
          truncated += 1;
        }
      }
    }
    if (excluded > 0) {
      issues.push({ sourceKey: alias, code: 'excluded', omittedCount: excluded });
    }
    if (truncated > 0) {
      issues.push({ sourceKey: alias, code: 'truncated', omittedCount: truncated });
    }
  }
  const missing = selection.contributionKeys.filter(
    (key) => !batches.some((batch) => batch.sourceKey === key),
  ).length;
  if (missing > 0) {
    issues.push({ sourceKey: 'contributions', code: 'unavailable', omittedCount: missing });
  }
  const payload = {
    schemaVersion: 1,
    createdAt: Date.now(),
    selection: {
      includeRecentErrors: selection.includeRecentErrors,
      includeRun: selection.run !== undefined,
      contributionCount: selection.contributionKeys.length,
    },
    environment: { appVersion: null, hostVersion: HOST_VERSION, platform: process.platform },
    entries: entries.slice(0, 4000),
    issues,
  };
  const text = `${JSON.stringify(payload, null, 2)}\n`;
  if (Buffer.byteLength(text) > 8 * 1024 * 1024) {
    throw new HostError('DIAGNOSTIC_TOO_LARGE', '诊断内容超过导出上限。请缩小收集范围后重试。');
  }
  signal?.throwIfAborted();
  const sha256 = createHash('sha256').update(text).digest('hex');
  const store = storeOf(host);
  const snapshotId = store.put(signal ?? host, {
    text,
    sha256,
    assertCurrent: () => generation.assertCurrent(),
    cancellation: new AbortController(),
  });
  await recordDiagnosticActivity(host, 'prepared', Buffer.byteLength(text)).catch(() => undefined);
  return {
    snapshotId,
    expiresAt: payload.createdAt + 600_000,
    payload: structuredClone(payload),
    bytes: Buffer.byteLength(text),
    sha256,
  };
}

export async function exportDiagnostics(
  host: ToposHost,
  snapshotId: string,
  sha256: string,
  destinationToken: string,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const snapshot = storeOf(host).get(signal ?? host, snapshotId);
  if (sha256 !== snapshot.sha256) {
    throw new HostError('DIAGNOSTIC_HASH_MISMATCH', '诊断预览已变化。请重新核对预览后导出。');
  }
  if (snapshot.exported === undefined) {
    snapshot.assertCurrent();
    const exporting = AbortSignal.any([
      snapshot.cancellation.signal,
      ...(signal === undefined ? [] : [signal]),
    ]);
    snapshot.exported = resolveExportDestination(
      host,
      destinationToken,
      'diagnostics',
      signal ?? host,
    )
      .then((target) => {
        snapshot.assertCurrent();
        return publishLocalExport(target, snapshot.text, exporting);
      })
      .then(async (receipt) => {
        await recordDiagnosticActivity(host, 'exported', receipt.bytes).catch(() => undefined);
        return receipt;
      })
      .catch((error: unknown) => {
        delete snapshot.exported;
        throw error;
      });
  }
  return snapshot.exported;
}
export function discardDiagnostics(host: ToposHost, snapshotId: string, signal?: AbortSignal) {
  try {
    storeOf(host)
      .get(signal ?? host, snapshotId)
      .cancellation.abort();
  } catch {
    /* 丢弃已失效快照仍然幂等；不能影响其他连接。 */
  }
  storeOf(host).discard(signal ?? host, snapshotId);
  return { discarded: true };
}

/** 下载桥只交付仍有效的同连接快照；浏览器不能绕过贡献换代与摘要校验。 */
export function diagnosticExportPreview(
  host: ToposHost,
  snapshotId: string,
  sha256: string,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const snapshot = storeOf(host).get(signal ?? host, snapshotId);
  if (snapshot.sha256 !== sha256) {
    throw new HostError('DIAGNOSTIC_HASH_MISMATCH', '诊断预览已变化。请重新准备报告。');
  }
  snapshot.assertCurrent();
  return { fileName: 'diagnostics.json', text: snapshot.text, sha256: snapshot.sha256 };
}
