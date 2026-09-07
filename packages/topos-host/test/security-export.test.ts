import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { expect, it } from 'vitest';
import { dispatchControl } from '@/control.js';
import { withHost } from '@/../test/support.js';

it('宿主导出真实独占文件，JSONL 保留原文、CSV 不含原文；旧内容接口继续可用', async () => {
  await withHost(async (host) => {
    await host.security.audit.append({
      id: 'sensitive',
      at: Date.now(),
      type: 'approval.requested',
      actionSummary: '调用',
      rawInput: { token: 'audit-private-token' },
    });
    const exportFile = async (format: string, confirmed = true) => {
      const response = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'security.audit.export',
        params: { format, confirmed, destination: 'file' },
      });
      if ('error' in response) {
        throw new Error(JSON.stringify(response.error));
      }
      return response.result as { path: string };
    };
    const jsonl = await exportFile('jsonl');
    const csv = await exportFile('csv');
    const another = await exportFile('jsonl');
    expect(jsonl.path).toEqual(expect.any(String));
    expect(path.dirname(jsonl.path)).toBe(
      path.join(host.process.layout.user(host.userId).security, 'exports'),
    );
    expect(new Set([jsonl.path, csv.path, another.path]).size).toBe(3);
    expect(await readFile(jsonl.path, 'utf8')).toContain('audit-private-token');
    expect(await readFile(csv.path, 'utf8')).not.toContain('audit-private-token');
    if (process.platform !== 'win32') {
      expect((await stat(jsonl.path)).mode & 0o777).toBe(0o600);
      expect((await stat(path.dirname(jsonl.path))).mode & 0o777).toBe(0o700);
    }
    await expect(exportFile('jsonl', false)).rejects.toThrow();
    const legacy = await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 2,
      method: 'security.audit.export',
      params: { format: 'csv' },
    });
    expect(legacy).toMatchObject({ result: { content: expect.any(String) } });
  });
});
