/**
 * 不耗额度的几项对照：
 *  proxy    —— 不设 NO_PROXY 时，回环地址的工具服务连不连得上（本机开着系统代理）。
 *  startup  —— 启动参数 `-c mcp_servers.<不存在>.enabled=false` 时 app-server 的表现（调研里说的启动坑）。
 *  resume   —— 进程重启后 thread/resume 带新的 url，线程连的是新地址还是旧地址（宿主重启后端口会变）。
 *  dynamic  —— thread/start 的 dynamicTools + item/tool/call：不起 HTTP 服务的另一条路是否可用。
 *
 * 用法：node codex-04-misc.mjs [proxy|startup|resume|dynamic ...]
 */
import {
  Codex,
  callExec,
  completedItems,
  lastToolOutput,
  mcpStartup,
  sayDone,
  scripted,
  show,
  startProbeServer,
  startSpyModel,
  toolNames,
} from './lib.mjs';

const NAME = 'topos_probe';
const NO_PROXY = { NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' };
const base = { cwd: process.cwd(), sandbox: 'read-only', approvalPolicy: 'never' };

async function settled(codex, threadId) {
  await codex.waitFor(
    (m) =>
      m.method === 'mcpServer/startupStatus/updated' &&
      m.params.name === NAME &&
      m.params.threadId === threadId &&
      m.params.status !== 'starting',
    20000,
  );
  return mcpStartup(codex, NAME)
    .filter((entry) => entry.threadId === threadId)
    .map((entry) => `${entry.status}${entry.error ? `: ${entry.error.slice(0, 160)}` : ''}`);
}

const CASES = {
  async proxy() {
    for (const [label, env] of [
      ['不设 NO_PROXY', { NO_PROXY: '', no_proxy: '' }],
      ['NO_PROXY=127.0.0.1,localhost', NO_PROXY],
    ]) {
      const probe = await startProbeServer('codex-04-proxy-mcp');
      const codex = new Codex('codex-04-proxy-rpc', { env });
      try {
        await codex.initialize();
        const started = await codex.request('thread/start', {
          ...base,
          ephemeral: true,
          config: { mcp_servers: { [NAME]: { url: probe.url('/mcp/proxy') } } },
        });
        show(`proxy：${label}`, {
          startup: await settled(codex, started.thread.id),
          probeRequests: probe.requests.length,
        });
      } finally {
        await codex.stop();
        await probe.close();
      }
    }
  },

  async startup() {
    const codex = new Codex('codex-04-startup-rpc', {
      args: ['-c', 'mcp_servers.zzz_not_configured.enabled=false', 'app-server'],
    });
    const outcome = await Promise.race([
      codex.initialize().then(
        () => 'initialize 成功',
        (error) => `initialize 报错：${error.message}`,
      ),
      codex.exited.then((exit) => `进程退出：${JSON.stringify(exit)}`),
    ]);
    const thread =
      outcome === 'initialize 成功'
        ? await codex.request('thread/start', { ...base, ephemeral: true }).then(
            () => 'thread/start 成功',
            (error) => `thread/start 报错：${error.message}`,
          )
        : '未执行';
    show('startup：-c mcp_servers.zzz_not_configured.enabled=false', {
      outcome,
      thread,
      stderr: codex.stderr.slice(-400),
    });
    await codex.stop();
  },

  async resume() {
    const first = await startProbeServer('codex-04-resume-mcp-a');
    const second = await startProbeServer('codex-04-resume-mcp-b');
    const spy = await startSpyModel('codex-04-resume-model');
    let threadId;
    let codex = new Codex('codex-04-resume-rpc-a', { env: NO_PROXY });
    try {
      await codex.initialize();
      // 续接要读落盘的线程，所以这一条不能是 ephemeral；结束时用 thread/delete 清掉。
      const started = await codex.request('thread/start', {
        ...base,
        config: { ...spy.config(), mcp_servers: { [NAME]: { url: first.url('/mcp/before') } } },
      });
      threadId = started.thread.id;
      await settled(codex, threadId);
      await codex.turn(threadId, 'hi', 60000);
    } finally {
      await codex.stop();
      await first.close();
    }
    codex = new Codex('codex-04-resume-rpc-b', { env: NO_PROXY });
    try {
      await codex.initialize();
      const resumed = await codex
        .request('thread/resume', {
          threadId,
          ...base,
          config: { ...spy.config(), mcp_servers: { [NAME]: { url: second.url('/mcp/after') } } },
        })
        .then(
          () => 'thread/resume 成功',
          (error) => `thread/resume 报错：${error.message}`,
        );
      const startup = await settled(codex, threadId);
      const called = await codex
        .request('mcpServer/tool/call', { threadId, server: NAME, tool: 'probe', arguments: {} })
        .catch((error) => ({ error: error.message }));
      show('resume：进程重启后带新 url 续接', {
        resumed,
        startup,
        called,
        newServerPaths: [...new Set(second.requests.map((entry) => entry.path))],
      });
      const removed = await codex.request('thread/delete', { threadId }).then(
        () => '已删除',
        (error) => `删除失败：${error.message}`,
      );
      show('resume：清理探针线程', removed);
    } finally {
      await codex.stop();
      await second.close();
      await spy.close();
    }
  },

  async dynamic() {
    const spy = await startSpyModel('codex-04-dynamic-model', (body) => {
      if (lastToolOutput(body) !== undefined) {
        return sayDone();
      }
      const direct = toolNames(body).some((name) => name.endsWith('topos_dyn_probe'));
      return direct
        ? scripted([
            {
              type: 'function_call',
              call_id: 'call_dyn',
              name: 'topos_dyn_probe',
              arguments: '{}',
            },
          ])
        : callExec('text(JSON.stringify(await tools.topos_dyn_probe({})))');
    });
    for (const experimentalApi of [false, true]) {
      const calls = [];
      const codex = new Codex(`codex-04-dynamic-rpc-${String(experimentalApi)}`, {
        env: NO_PROXY,
        onServerRequest: (message) => {
          if (message.method !== 'item/tool/call') {
            return undefined;
          }
          calls.push(message);
          return { contentItems: [{ type: 'inputText', text: 'DYN_PROBE_OK' }], success: true };
        },
      });
      try {
        await codex.initialize({ experimentalApi });
        const before = spy.requests.length;
        const started = await codex
          .request('thread/start', {
            ...base,
            ephemeral: true,
            config: spy.config(),
            dynamicTools: [
              {
                name: 'topos_dyn_probe',
                description: 'Dynamic probe tool.',
                inputSchema: { type: 'object', properties: {} },
              },
            ],
          })
          .catch((error) => ({ error: error.message }));
        if (started.error) {
          show(`dynamic：experimentalApi=${String(experimentalApi)}`, {
            threadStartError: started.error,
          });
          continue;
        }
        const { done } = await codex.turn(started.thread.id, 'go', 60000);
        const request = spy.requests.slice(before).find((r) => r.http === 'POST');
        show(`dynamic：experimentalApi=${String(experimentalApi)}`, {
          turn: done?.params.turn.status ?? '超时',
          visibleDirectly: toolNames(request?.body).filter((name) => name.includes('topos_dyn')),
          hostCalls: calls.map((call) => call.params),
          items: completedItems(codex, started.thread.id)
            .filter((item) => item.type === 'dynamicToolCall')
            .map((item) => item),
        });
      } finally {
        await codex.stop();
      }
    }
    await spy.close();
  },
};

const wanted = process.argv.slice(2);
for (const name of wanted.length === 0 ? Object.keys(CASES) : wanted) {
  await CASES[name]();
}
