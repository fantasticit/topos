import { publicImportEntry } from './public-entry.mjs';
import { EventEmitter } from 'node:events';
import { PassThrough, Writable } from 'node:stream';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { repo } from './common.mjs';

// 只用于诊断同步 SDK 接口与异步公开监督器的兼容性，不是产品实现或授权端口替代品。
export async function supervisorProbe(c) {
  const require = createRequire(join(repo, 'packages/topos-plugin-external-agent/package.json'));
  const entry = publicImportEntry(require.resolve('@topos/plugin-node-api/package.json'), './node');
  const { createNodeProcessSupervisor } = await import(pathToFileURL(entry).href);
  const supervisor = createNodeProcessSupervisor({ resolveProgram: async (command) => command });
  return {
    async dispose() {
      await supervisor.dispose();
    },
    spawn(o) {
      const events = new EventEmitter();
      const stdout = new PassThrough();
      let handle;
      let killed = false;
      let exitCode = null;
      let signalCode = null;
      const launched = supervisor.launch({
        command: o.command,
        args: o.args,
        cwd: o.cwd ?? c.cwd,
        env: Object.fromEntries(
          Object.entries(o.env).filter(([, value]) => typeof value === 'string'),
        ),
        stdout: (b) => stdout.write(b),
        stderr: (b) => c.log('supervisor-stderr', { text: b.toString() }),
      });
      c.trackExit(launched.then((h) => h.exited));
      const stdin = new Writable({
        write(chunk, encoding, callback) {
          launched.then((h) => h.write(chunk.toString())).then(() => callback(), callback);
        },
        final(callback) {
          launched.then((h) => h.end()).then(() => callback(), callback);
        },
      });
      stdin.on('error', (e) => events.emit('error', e));
      const stop = () => {
        killed = true;
        void launched.then((h) => h.stop()).catch((e) => events.emit('error', e));
      };
      const onAbort = () => stop();
      o.signal.addEventListener('abort', onAbort, { once: true });
      launched
        .then((h) => {
          handle = h;
          c.log('supervisor-launched', { pid: h.pid });
          if (o.signal.aborted) {
            stop();
          }
          return h.exited;
        })
        .then((exit) => {
          exitCode = exit.code;
          signalCode = exit.signal ?? null;
          stdout.end();
          o.signal.removeEventListener('abort', onAbort);
          c.log('supervisor-exit', exit);
          events.emit('exit', exitCode, signalCode);
        })
        .catch((e) => {
          stdout.end();
          events.emit('error', e);
        });
      Object.assign(events, {
        stdin,
        stdout,
        kill(signal) {
          if (signal === 'SIGINT' && handle?.interrupt) {
            handle.interrupt();
          } else {
            stop();
          }
          return true;
        },
      });
      return Object.defineProperties(events, {
        killed: { get: () => killed },
        exitCode: { get: () => exitCode },
        signalCode: { get: () => signalCode },
      });
    },
  };
}
