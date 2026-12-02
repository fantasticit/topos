import { setTimeout, clearTimeout } from 'node:timers';
// 只接受调用方持有的子进程句柄，不按端口、数据根或进程名终止进程。
export async function stopChild(child, graceMs = 5000) {
  if (!child) {
    return;
  }
  const closeStreams = () => {
    child.stdout?.destroy();
    child.stderr?.destroy();
    child.stdin?.destroy();
  };
  if (child.exitCode !== null || child.signalCode !== null) {
    closeStreams();
    return;
  }
  try {
    await new Promise((resolve, reject) => {
      let timer;
      const finish = (error) => {
        clearTimeout(timer);
        child.removeListener('exit', onExit);
        child.removeListener('error', onError);
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      };
      const onExit = () => finish();
      const onError = (error) => finish(error);
      child.once('exit', onExit);
      child.once('error', onError);
      timer = setTimeout(() => {
        child.kill('SIGKILL');
        timer = setTimeout(() => finish(new Error('测试子进程未能退出')), graceMs);
      }, graceMs);
      child.kill('SIGTERM');
    });
  } finally {
    closeStreams();
  }
}
export async function closeOwnedHost(connection, stop = stopChild) {
  if (connection?.reused || !connection?.child) {
    return { action: 'preserve-reused-host' };
  }
  await stop(connection.child);
  return { action: 'closed-owned-host', pid: connection.child.pid };
}
