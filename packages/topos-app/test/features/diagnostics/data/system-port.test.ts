import { createHash, webcrypto } from 'node:crypto';
import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, expect, it, vi } from 'vitest';
import { createSystemPort, downloadSnapshot } from '@/features/diagnostics/data/system-port.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
afterEach(() => vi.unstubAllGlobals());
it('同一连接端口身份稳定，下载摘要错误不触发文件发布', async () => {
  const call = vi.fn(async () => ({ value: 1 }));
  const bridge = { call, closed: new Promise(() => undefined) } as unknown as HostBridge;
  const first = createSystemPort(bridge);
  expect(createSystemPort(bridge)).toBe(first);
  expect(await first.request('about.read')).toEqual({ value: 1 });
  vi.stubGlobal('crypto', webcrypto);
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click');
  await expect(
    downloadSnapshot({ fileName: 'report.json', text: '{}', sha256: 'wrong' }),
  ).rejects.toBeInstanceOf(Error);
  expect(click).not.toHaveBeenCalled();
  click.mockRestore();
});

it('下载正确字节并释放临时地址，取消后不能发布文件', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('Blob', NodeBlob);
  const create = vi.fn<typeof URL.createObjectURL>(() => 'blob:local-report');
  const revoke = vi.fn();
  const OriginalURL = URL;
  vi.stubGlobal(
    'URL',
    class extends OriginalURL {
      static override createObjectURL = create;
      static override revokeObjectURL = revoke;
    },
  );
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  const text = '{"schemaVersion":1}';
  const snapshot = {
    fileName: 'report.json',
    text,
    sha256: createHash('sha256').update(text).digest('hex'),
  };
  await downloadSnapshot(snapshot);
  expect(click).toHaveBeenCalledTimes(1);
  expect(await (create.mock.calls[0]?.[0] as unknown as NodeBlob).text()).toBe(text);
  const cancelled = new AbortController();
  cancelled.abort();
  await expect(downloadSnapshot(snapshot, cancelled.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(click).toHaveBeenCalledTimes(1);
  click.mockRestore();
  await vi.runOnlyPendingTimersAsync();
  expect(revoke).toHaveBeenCalledWith('blob:local-report');
  vi.useRealTimers();
});

it('原生保存取消不报告发布，也不退回浏览器下载', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const invoke = vi.fn(async () => false);
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click');
  const text = '{}';
  await expect(
    downloadSnapshot({
      fileName: 'report.json',
      text,
      sha256: createHash('sha256').update(text).digest('hex'),
    }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(invoke).toHaveBeenCalledWith('save_text_file', { name: 'report.json', text });
  expect(click).not.toHaveBeenCalled();
  click.mockRestore();
});
