import process from 'node:process';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { stopChild } from './lifecycle.mjs';

const directory = path.dirname(fileURLToPath(import.meta.url));
const mode = process.argv[2];
if (!['dev', 'prod'].includes(mode)) {
  throw new Error('用法：node packages/topos-app/test/performance/measure.mjs dev|prod');
}
const child = (name, env) =>
  spawn(process.execPath, [path.join(directory, name), mode], {
    env: { ...process.env, ...env },
    stdio: ['inherit', 'pipe', 'pipe'],
  });
const exitCode = (child) =>
  new Promise((resolve) => {
    child.once('exit', (code) => resolve(code ?? 1));
    child.once('error', () => resolve(1));
  });
let aborted = false;
let current;
const abort = () => {
  aborted = true;
  current?.kill('SIGTERM');
};
process.once('SIGINT', abort);
process.once('SIGTERM', abort);
let failed = false;
try {
  for (const profiling of process.env.R27G_PROFILE === undefined
    ? ['0', '1']
    : [process.env.R27G_PROFILE]) {
    if (aborted) {
      break;
    }
    const env = {
      R27G_MODE: mode,
      R27G_PROFILE: profiling,
      R27G_OUT: `${process.env.R27G_OUT ?? '/private/tmp/topos-r27g'}/${mode}-${profiling === '1' ? 'profile' : 'baseline'}`,
    };
    const server = child('serve.mjs', env);
    current = server;
    const serverExit = exitCode(server);
    let runner;
    try {
      let ready;
      const started = new Promise((resolve) => {
        ready = resolve;
      });
      let output = '';
      server.stdout.on('data', (data) => {
        process.stdout.write(data);
        output = (output + data).slice(-2000);
        if (output.includes('http://127.0.0.1:5177/')) {
          ready(true);
        }
      });
      server.stderr.pipe(process.stderr);
      if (!(await Promise.race([started, serverExit.then(() => false)]))) {
        throw new Error('诊断服务器启动失败，查看上方日志及端口占用。');
      }
      if (aborted) {
        break;
      }
      runner = child('run.mjs', env);
      current = runner;
      runner.stdout.pipe(process.stdout);
      runner.stderr.pipe(process.stderr);
      const code = await exitCode(runner);
      failed ||= code !== 0;
    } finally {
      await stopChild(runner);
      // 服务先关闭 Vite/preview，再关闭仅由本轮启动的宿主；保留复用宿主。
      await stopChild(server, 15000);
      console.log(`R27g lifecycle server-and-runner-closed ${mode} profile=${profiling}`);
      current = undefined;
    }
  }
} finally {
  process.removeListener('SIGINT', abort);
  process.removeListener('SIGTERM', abort);
}
if (failed || aborted) {
  process.exitCode = 2;
}
