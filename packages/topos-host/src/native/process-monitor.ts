import { randomUUID } from 'node:crypto';
import type { DuplexProcess } from '@topos/plugin-node-api';
import { readNodeProcessBirth, type NodeProcessBackendPort } from '@topos/plugin-node-api/node';
import type { ToposHost } from '../host.js';
import { nativeError } from './window-registry.js';
import { scanOsProcesses, type OsProcessSample } from './os-processes.js';

interface Registration {
  ref: string;
  pid: number;
  birth: string | null;
  sampleBirth: string | null;
  generation: string;
  scope: { kind: string; id: string };
  handle: DuplexProcess;
  exited: boolean;
}
interface ProcessEntry {
  opaqueRef: string;
  pid: number;
  startIdentity: string | null;
  spawnGeneration: string;
  scope: { kind: string; id: string };
  displayName?: string;
  cpuPercent: number | null;
  rssBytes: number | null;
  processCount: number;
  canTerminate: boolean;
}
interface ProcessSnapshot {
  state: string;
  revision: number;
  observedAt?: number;
  entries: ProcessEntry[];
  stale?: boolean;
}
export class ProcessObservation {
  private readonly registered = new Map<string, Registration>();
  private readonly previous = new Map<string, { at: number; cpu: number }>();
  private revision = 0;
  private latest: ProcessSnapshot | undefined;
  private readonly confirmations = new Map<
    string,
    { owner: object; ref: string; revision: number; expiresAt: number }
  >();
  available = false;
  constructor(
    private readonly scan = scanOsProcesses,
    private readonly now = Date.now,
    private readonly birthOf = readNodeProcessBirth,
  ) {}
  async register(
    handle: DuplexProcess,
    pid: number | undefined,
    scope: { kind: string; id: string },
  ) {
    if (pid === undefined) {
      return;
    }
    let exited = false;
    void handle.exited.then(() => {
      exited = true;
    });
    const rows = await this.scan().catch(() => []);
    if (exited) {
      return;
    }
    const ref = randomUUID();
    const record = {
      ref,
      pid,
      birth: await this.birthOf(pid),
      sampleBirth: rows.find((row) => row.pid === pid)?.startIdentity ?? null,
      generation: randomUUID(),
      scope,
      handle,
      exited: false,
    };
    this.registered.set(ref, record);
    void handle.exited.then(() => {
      record.exited = true;
      this.registered.delete(ref);
      this.previous.delete(ref);
    });
  }
  async read(): Promise<ProcessSnapshot> {
    if (!this.available) {
      return { state: 'unavailable', revision: this.revision, entries: [] };
    }
    try {
      const rows = await this.scan();
      const observedAt = this.now();
      const used = new Set<number>();
      const entries: ProcessEntry[] = [];
      for (const record of this.registered.values()) {
        const root = rows.find(
          (row) => row.pid === record.pid && row.startIdentity === record.sampleBirth,
        );
        if (root === undefined || record.exited) {
          continue;
        }
        const tree = descendants(root, rows).filter((row) => !used.has(row.pid));
        for (const row of tree) {
          used.add(row.pid);
        }
        if (tree.length === 0) {
          continue;
        }
        const cpu = tree.reduce((sum, row) => sum + row.cpuMs, 0);
        const previous = this.previous.get(record.ref);
        const cpuPercent =
          previous === undefined || observedAt <= previous.at || cpu < previous.cpu
            ? null
            : ((cpu - previous.cpu) * 100) / (observedAt - previous.at);
        this.previous.set(record.ref, { at: observedAt, cpu });
        entries.push({
          opaqueRef: record.ref,
          pid: record.pid,
          startIdentity: record.birth,
          spawnGeneration: record.generation,
          scope: record.scope,
          cpuPercent,
          rssBytes: tree.reduce((sum, row) => sum + row.rssBytes, 0),
          processCount: tree.length,
          canTerminate: record.birth !== null,
        });
      }
      const own = this.ownEntry(rows, observedAt);
      if (own !== null) {
        entries.unshift(own);
      }
      this.latest = { state: 'ready', revision: ++this.revision, observedAt, entries };
      return this.latest;
    } catch {
      if (this.latest !== undefined) {
        return {
          ...this.latest,
          state: 'unavailable',
          stale: true,
          entries: this.latest.entries.map((entry) => ({ ...entry, canTerminate: false })),
        };
      }
      return { state: 'unavailable', revision: this.revision, entries: [] };
    }
  }
  private ownEntry(rows: OsProcessSample[], observedAt: number): ProcessEntry | null {
    const own = rows.find((row) => row.pid === process.pid);
    if (own === undefined) {
      return null;
    }
    const previous = this.previous.get('application-self');
    const cpuPercent =
      previous === undefined || observedAt <= previous.at || own.cpuMs < previous.cpu
        ? null
        : ((own.cpuMs - previous.cpu) * 100) / (observedAt - previous.at);
    this.previous.set('application-self', { at: observedAt, cpu: own.cpuMs });
    return {
      opaqueRef: 'application-self',
      pid: own.pid,
      startIdentity: own.startIdentity,
      spawnGeneration: 'current',
      scope: { kind: 'application', id: 'current' },
      displayName: '后台服务',
      cpuPercent,
      rssBytes: own.rssBytes,
      processCount: 1,
      canTerminate: false,
    };
  }
  previewTermination(owner: object, ref: string, revision: number) {
    const record = this.registered.get(ref);
    if (
      revision !== this.revision ||
      record === undefined ||
      record.birth === null ||
      record.exited
    ) {
      return nativeError('PROCESS_UNAVAILABLE', '无法确认所选进程。请刷新后重试。');
    }
    const token = randomUUID();
    const expiresAt = this.now() + 30_000;
    for (const [key, value] of this.confirmations) {
      if (value.expiresAt <= this.now()) {
        this.confirmations.delete(key);
      }
    }
    if (this.confirmations.size >= 128) {
      return nativeError('PROCESS_CONFIRMATION_LIMIT', '待确认操作过多。请完成已有操作后重试。');
    }
    this.confirmations.set(token, { owner, ref, revision, expiresAt });
    return { token, expiresAt, scope: record.scope, forceRequired: true };
  }
  async confirmTermination(owner: object, token: string, force: boolean) {
    const preview = this.confirmations.get(token);
    if (
      preview === undefined ||
      preview.owner !== owner ||
      preview.expiresAt <= this.now() ||
      !force
    ) {
      return nativeError(
        'PROCESS_CONFIRMATION_INVALID',
        '结束操作尚未确认或已过期。请重新查看进程范围后确认。',
      );
    }
    this.confirmations.delete(token);
    return this.terminate(preview.ref, preview.revision);
  }
  async terminate(ref: string, revision: number) {
    if (revision !== this.revision) {
      return nativeError('PROCESS_SAMPLE_STALE', '资源记录已更新。请刷新后重新选择。');
    }
    const record = this.registered.get(ref);
    if (record === undefined || record.birth === null || record.exited) {
      return nativeError('PROCESS_UNAVAILABLE', '该进程已结束或不属于可结束范围。请刷新列表。');
    }
    const fresh = await this.scan();
    const root = fresh.find((row) => row.pid === record.pid);
    if (
      root?.startIdentity !== record.sampleBirth ||
      (await this.birthOf(record.pid)) !== record.birth ||
      record.exited
    ) {
      return nativeError('PROCESS_IDENTITY_CHANGED', '进程身份已变化。请刷新列表后重新确认。');
    }
    // 调用登记时取得的监督句柄；不按客户端 PID 发信号，也不创建替代句柄。
    await record.handle.stop();
    return { exited: true };
  }
}
function descendants(root: OsProcessSample, rows: OsProcessSample[]) {
  const result = [root];
  const seen = new Set([root.pid]);
  for (let i = 0; i < result.length; i++) {
    const parent = result[i];
    for (const row of rows) {
      if (row.ppid === parent?.pid && !seen.has(row.pid)) {
        seen.add(row.pid);
        result.push(row);
      }
    }
  }
  return result;
}
const monitors = new WeakMap<ToposHost, ProcessObservation>();
export function processObservationOf(host: ToposHost) {
  let monitor = monitors.get(host);
  if (monitor === undefined) {
    monitor = new ProcessObservation();
    monitors.set(host, monitor);
  }
  return monitor;
}
export function observeProcessBackend(
  host: ToposHost,
  backend: NodeProcessBackendPort,
): NodeProcessBackendPort {
  const monitor = processObservationOf(host);
  monitor.available = true;
  return {
    async launch(authorized, launch) {
      const child = await backend.launch(authorized, launch);
      await monitor.register(child, child.pid, {
        kind: authorized.scope.kind,
        id: authorized.scope.id,
      });
      return child;
    },
    async dispose() {
      await backend.dispose?.();
    },
  };
}
