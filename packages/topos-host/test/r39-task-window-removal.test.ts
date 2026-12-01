import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { dispatchControl } from '@/control.js';
import { ToposHost } from '@/host.js';
import { disposeTestHost } from '@test/support.js';

/**
 * R39：独立任务浮窗整体删除。旧版本落盘的浮窗偏好在升级后被忽略：
 * 宿主照常启动并提供任务摘要，已删除的方法按未知方法拒收，旧文件不被改写。
 */
const LEGACY = JSON.stringify({
  schemaVersion: 1,
  enabled: true,
  position: 'bottom-right',
  display: { id: '0:0:1920:1080' },
});

function hostAt(home: string) {
  return new ToposHost({ home, homedir: home, env: {}, deferPluginBackgroundServices: true });
}
function legacyKey(host: ToposHost) {
  return path.join(
    host.process.layout.user(host.userId).dataDir('task-island'),
    'preferences.json',
  );
}
async function call(host: ToposHost, method: string, params?: Record<string, unknown>) {
  return JSON.parse(
    JSON.stringify(
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method,
        ...(params === undefined ? {} : { params }),
      }),
    ),
  );
}

it('旧浮窗偏好存在时宿主照常启动，已删除方法按未知方法拒收', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-r39-'));
  const before = hostAt(home);
  await before.process.docs.write(legacyKey(before), LEGACY);
  await before.closePluginBackgroundServices();
  await before.dispose();

  const host = hostAt(home);
  try {
    const summary = await call(host, 'desktop.summary.read', { timeZone: 'UTC' });
    expect(summary.error).toBeUndefined();
    expect(Array.isArray(summary.result.tasks)).toBe(true);
    for (const method of [
      'task-island.preferences.get',
      'task-island.preferences.set',
      'task-status.snapshot',
      'desktop.attention.read',
      'desktop.attention.answer',
    ]) {
      const answer = await call(host, method, {});
      expect(answer.result).toBeUndefined();
      expect(answer.error.code).toBe(-32601);
    }
    // 旧文件只是被忽略，不在升级时改写。
    expect(await host.process.docs.read(legacyKey(host))).toBe(LEGACY);
  } finally {
    await disposeTestHost(host, home);
  }
});
