import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { repo } from './services.mjs';

export async function connect(listening) {
  const socket = new globalThis.WebSocket(
    `${listening.controlUrl}?token=${listening.mintTicket()}`,
  );
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  let sequence = 0;
  const pending = new Map();
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    const callback = pending.get(message.id);
    if (!callback) {
      return;
    }
    pending.delete(message.id);
    clearTimeout(callback.timer);
    if (message.error) {
      callback.reject(new Error(JSON.stringify(message.error)));
    } else {
      callback.resolve(message.result);
    }
  };
  return {
    close: () => socket.close(),
    rpc(method, params = {}) {
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`请求超时：${method}`));
        }, 60000);
        pending.set(id, { resolve, reject, timer });
        socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      });
    },
  };
}

export async function web(listening, artifactRoot) {
  const require = createRequire(path.join(repo, 'packages/topos-app/package.json'));
  const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
  const { default: react } = await import(
    pathToFileURL(require.resolve('@vitejs/plugin-react')).href
  );
  const server = await createServer({
    configFile: false,
    root: path.join(repo, 'packages/topos-app'),
    plugins: [
      react(),
      {
        name: 'isolated-acceptance-bootstrap',
        configureServer(vite) {
          vite.middlewares.use((request, response, next) => {
            if (!['/__topos-host', '/__topos-ticket'].includes(request.url)) {
              return next();
            }
            response.setHeader('content-type', 'application/json');
            response.end(
              JSON.stringify(
                request.url === '/__topos-host'
                  ? { port: listening.port }
                  : { ticket: listening.mintTicket() },
              ),
            );
          });
        },
      },
    ],
    resolve: { alias: { '@': path.join(repo, 'packages/topos-app/src') } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  const runtime = process.env.ACCEPTANCE_PLAYWRIGHT ?? require.resolve('playwright');
  const { chromium } = await import(pathToFileURL(runtime).href);
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  const packets = [];
  page.on('websocket', (socket) =>
    socket.on('framereceived', ({ payload }) => {
      try {
        packets.push(JSON.parse(String(payload)));
      } catch {
        /* Vite 热更新帧不是审批协议。 */
      }
    }),
  );
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
  return {
    page,
    errors,
    packets,
    artifactRoot,
    close: async () => {
      await browser.close();
      await server.close();
    },
  };
}

export async function configure(rpc, fixture) {
  await rpc('workspace.create', {
    workspaceId: 'acceptance',
    name: '审批验收',
    root: fixture.workspace,
  });
  await rpc('workspace.select', { workspaceId: 'acceptance' });
  const channel = await rpc('model.channel.upsert', {
    displayName: '本地验收',
    providerId: 'custom',
    protocol: 'openai-compatible',
    baseUrl: `http://127.0.0.1:${fixture.model.port}/v1`,
    auth: 'bearer',
    apiKey: 'acceptance-local-key',
  });
  await rpc('model.profile.create-many', {
    profiles: [
      {
        channelId: channel.id,
        displayName: '验收模型',
        remoteModelId: 'acceptance-model',
        purpose: 'chat',
        inputModalities: ['text'],
        outputModalities: ['text'],
        defaults: {},
        fillUsage: ['cacheReadTokens', 'cacheWriteTokens'],
      },
    ],
    defaultProfileIndex: 0,
  });
  const listing = await rpc('plugin.kernel.list');
  const plugin = listing.plugins.find((item) => item.id === 'acceptance-network');
  if (!plugin) {
    throw new Error(`验收插件未发现：${JSON.stringify(listing)}`);
  }
  await rpc('plugin.kernel.approve', { id: plugin.id, digest: plugin.digest });
  await rpc('mcp.upsert', {
    server: {
      id: 'acceptance',
      name: '隔离 MCP',
      transport: 'stdio',
      command: process.execPath,
      args: [path.join(fixture.here, 'mcp-server.mjs'), path.join(fixture.workspace, 'mcp.txt')],
      toolApproval: 'ask',
      connectTimeoutMs: 10000,
      callTimeoutMs: 10000,
    },
  });
  await rpc('mcp.activate', { id: 'acceptance' });
}
