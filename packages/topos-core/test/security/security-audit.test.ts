import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createSecurityAuditStore, type SecurityAuditEvent } from '@/security/security-audit';
import { createLocalDocStore } from '@/store/local/doc-store';
import { createLocalEventStore } from '@/store/local/event-store';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe('security/security-audit', () => {
  it('预览和清理数实际记录，不把末尾序号当记录数；预览过期时不删除', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-audit-count-'));
    roots.push(root);
    const events = createLocalEventStore<SecurityAuditEvent>({ root: path.join(root, 'events') });
    const store = createSecurityAuditStore({
      events: { ...events, lastSeq: async () => 99 },
      docs: createLocalDocStore({ root: path.join(root, 'index') }),
      now: () => Date.parse('2026-09-05T12:00:00Z'),
    });
    const event = {
      id: 'first',
      at: Date.parse('2026-09-04T12:00:00Z'),
      type: 'approval.requested',
      actionSummary: '计数',
    } as const;
    await store.append(event);
    expect(await store.previewPurge('2026-09-04', '2026-09-04')).toMatchObject({ records: 1 });
    await store.append({ ...event, id: 'second' });
    await expect(store.purgeDays('2026-09-04', '2026-09-04', 1)).rejects.toThrow();
    expect((await store.query()).total).toBe(2);
    expect(await store.purgeDays('2026-09-04', '2026-09-04', 2)).toEqual({ days: 1, records: 2 });
    expect((await store.query()).items.every((item) => item.type === 'audit.cleared')).toBe(true);
  });

  it.each(['2026-09-05', '2026-09-06', '2026-02-30'])(
    '拒绝清理未结束或不存在的日期 %s',
    async (day) => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-audit-date-'));
      roots.push(root);
      const store = createSecurityAuditStore({
        events: createLocalEventStore({ root: path.join(root, 'events') }),
        docs: createLocalDocStore({ root: path.join(root, 'index') }),
        now: () => Date.parse('2026-09-05T12:00:00Z'),
      });
      await expect(store.purgeDays(day, day)).rejects.toThrow();
    },
  );
  it('多个审计实例交错读写同一天时不丢记录且序号连续', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-security-shared-'));
    roots.push(root);
    const openEvents = () =>
      createLocalEventStore<SecurityAuditEvent>({ root: path.join(root, 'events') });
    const create = () =>
      createSecurityAuditStore({
        events: openEvents(),
        openEvents,
        docs: createLocalDocStore({ root: path.join(root, 'index') }),
      });
    const first = create();
    const second = create();
    const at = Date.now();
    const base = { at, type: 'approval.requested', actionSummary: '并发审计' } as const;
    await first.append({ ...base, id: 'first' });
    expect((await second.query()).total).toBe(1);
    await second.append({ ...base, id: 'second' });
    await first.append({ ...base, id: 'third' });
    expect((await second.query()).total).toBe(3);
    const seq: number[] = [];
    for await (const record of openEvents().read(new Date(at).toISOString().slice(0, 10))) {
      seq.push(record.seq);
    }
    expect(seq).toEqual([1, 2, 3]);
  });

  it('查询前清理过期分片，JSONL保留原文而CSV仅导出摘要', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-security-retention-'));
    roots.push(root);
    const now = Date.parse('2026-09-04T12:00:00.000Z');
    const store = createSecurityAuditStore({
      events: createLocalEventStore({ root: path.join(root, 'events') }),
      docs: createLocalDocStore({ root: path.join(root, 'index') }),
      now: () => now,
      retentionDays: 90,
    });
    const base = {
      id: 'audit-current',
      type: 'approval.requested',
      actionSummary: '调用外部工具',
      targetSummary: 'documents.search',
      resourceKind: 'external-tool',
      rawInput: { token: 'secret-value' },
    } as const;
    await store.append({ ...base, id: 'audit-old', at: Date.parse('2026-05-01T00:00:00Z') });
    await store.append({ ...base, at: now });

    expect((await store.query()).total).toBe(1);
    expect(await store.partitions()).toEqual(['2026-09-04']);
    expect(await store.exportJsonl()).toContain('secret-value');
    expect(await store.exportCsv()).not.toContain('secret-value');
  });

  it('CSV 摘要带操作说明一列，排在既有列之后', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-security-action-'));
    roots.push(root);
    const store = createSecurityAuditStore({
      events: createLocalEventStore({ root: path.join(root, 'events') }),
      docs: createLocalDocStore({ root: path.join(root, 'index') }),
      now: () => Date.parse('2026-09-04T12:00:00.000Z'),
    });
    await store.append({
      id: 'audit-action',
      at: Date.parse('2026-09-04T12:00:00.000Z'),
      type: 'approval.requested',
      actionSummary: '调用外部工具',
      action: 'action-sample-7',
    });

    const [header, row] = (await store.exportCsv()).split('\n');
    const columns = header?.split(',') ?? [];
    expect(columns.at(-1)).toBe('action');
    expect(columns.indexOf('exitCode')).toBe(columns.length - 2);
    expect(row?.split(',').at(-1)).toBe('action-sample-7');
  });

  it('按 UTC 自然日分片保存原始入参，并用同一审计编号连接执行结果', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-security-audit-'));
    roots.push(root);
    const store = createSecurityAuditStore({
      events: createLocalEventStore({ root: path.join(root, 'events') }),
      docs: createLocalDocStore({ root: path.join(root, 'index') }),
      now: () => Date.parse('2026-09-04T12:00:00.000Z'),
    });

    await store.append({
      id: 'audit-1',
      at: Date.parse('2026-09-04T01:00:00.000Z'),
      type: 'approval.requested',
      workspaceId: 'workspace-1',
      sessionId: 'session-1',
      callId: 'call-1',
      toolName: 'Write',
      resourceKind: 'file',
      actionSummary: '写入报告',
      targetSummary: 'C:\\workspace\\report.txt',
      rawInput: { path: 'C:\\workspace\\report.txt', content: 'secret' },
    });
    await store.append({
      id: 'audit-1',
      at: Date.parse('2026-09-04T01:00:01.000Z'),
      type: 'execution.resolved',
      workspaceId: 'workspace-1',
      sessionId: 'session-1',
      callId: 'call-1',
      toolName: 'Write',
      resourceKind: 'file',
      actionSummary: '写入报告',
      targetSummary: 'C:\\workspace\\report.txt',
      execution: { status: 'succeeded' },
    });

    const page = await store.query({ page: 1, pageSize: 50 });

    expect(page.total).toBe(2);
    expect(page.items.map((event) => event.type)).toEqual([
      'execution.resolved',
      'approval.requested',
    ]);
    expect(page.items[1]?.rawInput).toEqual({
      path: 'C:\\workspace\\report.txt',
      content: 'secret',
    });
    expect(await store.partitions()).toEqual(['2026-09-04']);
  });
});
