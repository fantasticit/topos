import process from 'node:process';
import { registerHooks } from 'node:module';
// 只在测试进程的模块加载中插入计时，不改宿主源码或磁盘产物。
export function instrumentHostSource(source) {
  const needle = 'const response = await dispatchControl(host, raw, disconnected.signal);';
  if (source.split(needle).length !== 2) {
    throw new Error('宿主计时注入点已改变，停止采样，需重新核对 listen 入口');
  }
  return `import { performance as r27gPerformance } from 'node:perf_hooks';
import { appendFile as r27gAppendFile } from 'node:fs';\n${source.replace(
    needle,
    `
const r27gStarted = r27gPerformance.now();
const r27gAt = Date.now();
${needle}
if (process.env.R27G_HOST_TIMINGS) {
  r27gAppendFile(process.env.R27G_HOST_TIMINGS, JSON.stringify({
    at: r27gAt, pid: process.pid, id: raw?.id, method: raw?.method,
    targetMethod: raw?.params?.method,
    durationMs: r27gPerformance.now() - r27gStarted,
    source: 'host-dispatch',
  }) + '\\n', (error) => {
    if (error) process.stderr.write('[R27g] 宿主计时写入失败\\n');
  });
}`,
  )}`;
}
if (process.env.R27G_HOST_TIMINGS) {
  registerHooks({
    load(url, context, nextLoad) {
      const result = nextLoad(url, context);
      if (!url.replaceAll('\\', '/').includes('/topos-host/dist/listen.js')) {
        return result;
      }
      return { ...result, source: instrumentHostSource(String(result.source)) };
    },
  });
}
