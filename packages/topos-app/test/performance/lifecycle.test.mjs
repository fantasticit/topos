import process from 'node:process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { closeOwnedHost, stopChild } from './lifecycle.mjs';

test('复用宿主不终止，也不操作其句柄', async () => {
  let calls = 0;
  const result = await closeOwnedHost({ reused: true, child: {} }, async () => {
    calls += 1;
  });
  assert.equal(calls, 0);
  assert.equal(result.action, 'preserve-reused-host');
});
test(
  '自有宿主和继承输出的服务都退出，不能只等服务 exit 而遗留后台进程',
  { timeout: 10000 },
  async () => {
    const moduleUrl = new URL('./lifecycle.mjs', import.meta.url).href;
    const script = `
    import { spawn } from 'node:child_process';
    import { closeOwnedHost } from ${JSON.stringify(moduleUrl)};
    const worker = spawn(process.execPath, ['-e', 'console.log("ready");setInterval(()=>{},1000)'], {stdio:['ignore','pipe','inherit']});
    worker.stdout.on('data', () => console.log(JSON.stringify({pid:worker.pid})));
    process.once('SIGTERM', async () => {await closeOwnedHost({reused:false,child:worker});});
  `;
    const server = spawn(process.execPath, ['--input-type=module', '-e', script], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    try {
      const [data] = await once(server.stdout, 'data');
      const { pid } = JSON.parse(String(data));
      const closed = once(server, 'close');
      await stopChild(server, 2000);
      await closed;
      assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    } finally {
      await stopChild(server, 1000);
    }
  },
);
