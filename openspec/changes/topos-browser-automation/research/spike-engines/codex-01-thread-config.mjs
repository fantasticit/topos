/**
 * 问题 1、3（不耗额度）：启动参数只有 `app-server`，仅在 thread/start 的 config 里按线程下发
 * `mcp_servers.<名> = { url }`。同一个进程开两个线程、各带一个不同的路径段。
 *
 * 观察：mcpServer/startupStatus/updated、mcpServerStatus/list（按线程）、宿主直调 mcpServer/tool/call，
 * 以及工具服务这一侧收到的路径、请求头与 _meta。
 *
 * 子进程带 NO_PROXY=127.0.0.1,localhost：本机开着系统代理时不带它连不上回环地址（对照见 codex-04 的 proxy）。
 *
 * 用法：node codex-01-thread-config.mjs [nested|dotted]
 */
import { Codex, mcpStartup, show, startProbeServer } from './lib.mjs';

const shape = process.argv[2] ?? 'nested';
const NAME = 'topos_probe';
const probe = await startProbeServer(`codex-01-${shape}-mcp`);
const codex = new Codex(`codex-01-${shape}-rpc`, {
  env: { NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' },
});

function configFor(path) {
  const url = probe.url(path);
  return shape === 'dotted'
    ? { [`mcp_servers.${NAME}.url`]: url }
    : { mcp_servers: { [NAME]: { url } } };
}

try {
  const init = await codex.initialize();
  show('initialize', { userAgent: init.userAgent, argv: codex.args });
  const threads = [];
  for (const path of ['/mcp/session-AAA', '/mcp/session-BBB']) {
    const started = await codex.request('thread/start', {
      cwd: process.cwd(),
      sandbox: 'read-only',
      approvalPolicy: 'never',
      ephemeral: true,
      config: configFor(path),
    });
    const threadId = started.thread.id;
    threads.push({ threadId, path });
    await codex.waitFor(
      (m) =>
        m.method === 'mcpServer/startupStatus/updated' &&
        m.params.name === NAME &&
        m.params.threadId === threadId &&
        m.params.status !== 'starting',
      20000,
    );
  }
  show('线程', threads);
  show(`启动状态通知（${NAME}）`, mcpStartup(codex, NAME));

  for (const { threadId, path } of threads) {
    const status = await codex
      .request('mcpServerStatus/list', { threadId, serverName: NAME, detail: 'toolsAndAuthOnly' })
      .catch((error) => ({ error: error.message }));
    show(`mcpServerStatus/list 线程 ${path}`, {
      error: status.error,
      servers: (status.data ?? []).map((server) => ({
        name: server.name,
        runtimeStatus: server.runtimeStatus,
        httpOrigin: server.httpOrigin,
        tools: Object.keys(server.tools ?? {}),
      })),
    });
    const called = await codex
      .request('mcpServer/tool/call', { threadId, server: NAME, tool: 'probe', arguments: {} })
      .catch((error) => ({ error: error.message }));
    show(`mcpServer/tool/call 线程 ${path}`, called);
  }

  // 不带 threadId 的全局清单里有没有这个服务（预期没有：它只存在于线程配置里）。
  const global = await codex
    .request('mcpServerStatus/list', { detail: 'toolsAndAuthOnly' })
    .catch((error) => ({ error: error.message }));
  show(
    '全局 mcpServerStatus/list 的服务名',
    global.error ?? (global.data ?? []).map((s) => s.name),
  );

  show(
    '工具服务收到的请求',
    probe.requests.map((entry) => ({
      http: entry.http,
      path: entry.path,
      rpc: entry.rpc.map((r) => `${r.method}${r.tool ? `(${r.tool})` : ''}`).join(','),
      _meta: entry.rpc.map((r) => r._meta).filter(Boolean),
    })),
  );
  const first = probe.requests.find((entry) => entry.rpc.some((r) => r.method === 'initialize'));
  show('initialize 请求头与 clientInfo', {
    headers: first?.headers,
    clientInfo: first?.rpc[0].clientInfo,
    capabilities: first?.rpc[0].capabilities,
  });
  const call = probe.requests.find((entry) => entry.rpc.some((r) => r.method === 'tools/call'));
  show('tools/call 请求头', call?.headers);
} finally {
  show('退出', await codex.stop());
  await probe.close();
  if (codex.stderr.trim()) {
    show('stderr 末尾', codex.stderr.slice(-1500));
  }
}
