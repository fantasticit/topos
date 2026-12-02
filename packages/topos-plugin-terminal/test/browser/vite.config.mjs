import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProcessContext } from '@topos/core';
import { createNodeProcessSupervisor } from '@topos/plugin-node-api/node';
import { createTerminalControl } from '../../dist/control.js';
import { createFixtureLifecycle } from './fixture-lifecycle.mjs';

const packageRoot = fileURLToPath(new URL('../..', import.meta.url));
const home = await mkdtemp(path.join(tmpdir(), 'topos-r27a-browser-'));
const runtime = createProcessContext({ home });
const supervisor = createNodeProcessSupervisor({ resolveProgram: async () => '/bin/bash' });
const control = createTerminalControl();
// 验收夹具在进程端口替换策略装配；授权策略仍由既有控制用例保护。
const context = {
  home,
  runtime,
  userId: 'r27a',
  sessions: {
    exists: async () => true,
    list: async () => [],
    create: async () => undefined,
    phase: () => 'idle',
  },
  processTasks: {
    open: async () => ({
      processes: {
        workspaceCwd: { kind: 'workspace' },
        launch: (options) =>
          supervisor.launch({
            command: '/bin/bash',
            args: ['--noprofile', '--norc', '-i'],
            cwd: home,
            env: { PATH: '/usr/bin:/bin', HISTFILE: '/dev/null', PS1: 'PROMPT> ' },
            pty: options.pty,
            stdout: options.stdout,
            stderr: options.stderr,
          }),
      },
      close: async () => undefined,
    }),
  },
};
const lifecycle = createFixtureLifecycle({
  handle: (userId, method, params) => control.handle({ ...context, userId }, method, params),
  dispose: async () => {
    await supervisor.dispose();
    runtime.dispose();
  },
  remove: () => rm(home, { recursive: true, force: true }),
});
export default {
  root: packageRoot,
  resolve: { alias: { '@': path.join(packageRoot, 'src') } },
  server: { host: '127.0.0.1', port: 4271, strictPort: true },
  plugins: [
    {
      name: 'r27a-pty-fixture',
      closeBundle: () => lifecycle.close(),
      configureServer(server) {
        server.middlewares.use('/__r27a/control', async (request, response) => {
          try {
            let body = '';
            for await (const chunk of request) {
              body += chunk;
            }
            const { runId, method, params = {} } = JSON.parse(body);
            if (typeof runId !== 'string' || !/^[a-f0-9-]{36}$/u.test(runId)) {
              throw new Error('验收运行标识无效。');
            }
            response.setHeader('Content-Type', 'application/json');
            response.end(JSON.stringify(await lifecycle.handle(`r27a-${runId}`, method, params)));
          } catch (error) {
            response.statusCode = 400;
            response.end(JSON.stringify({ error: error.message }));
          }
        });
        server.httpServer?.once('close', () => {
          void lifecycle.close().catch((error) => server.config.logger.error(String(error)));
        });
      },
    },
  ],
};
