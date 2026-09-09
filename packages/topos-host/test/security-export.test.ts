import { mkdir, readdir, readFile, stat, symlink } from 'node:fs/promises';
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

/*
 * **导出目录是个链接时，一个字都不写。**
 *
 * 这道闸挡的是"审计记录被引到别处去"：`mkdir` 对一个指向别处的符号链接不会报错，
 * 于是不看这一眼的话，导出会安安静静地写进链接指向的那个目录——而用户以为它在
 * 自己的用户数据目录里。写出去之后再发现就晚了，所以判据是**这次导出没执行**。
 */
it('导出目录是符号链接时拒绝导出，且一个字都没写出去', async () => {
  await withHost(async (host) => {
    const security = host.process.layout.user(host.userId).security;
    const elsewhere = path.join(security, 'elsewhere');
    await mkdir(elsewhere, { recursive: true });
    await mkdir(security, { recursive: true });
    await symlink(elsewhere, path.join(security, 'exports'));

    const response = await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 1,
      method: 'security.audit.export',
      params: { format: 'jsonl', confirmed: true, destination: 'file' },
    });

    expect((response as { error?: { data?: { code?: string } } }).error?.data?.code).toBe(
      'SECURITY_EXPORT_UNSAFE_PATH',
    );
    // 链接指向的那个目录里什么都没多出来——"拒绝"必须是真的没写。
    expect(await readdir(elsewhere)).toEqual([]);
  });
});
