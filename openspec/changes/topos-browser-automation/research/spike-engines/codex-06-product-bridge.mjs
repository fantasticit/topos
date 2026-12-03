/**
 * S6 的手动接线验证（不耗额度，不进自动用例）：真实的 `codex app-server` 真去连**产品代码里**的本机
 * 工具桥。驱动的是引擎包的 `CodexHosts` 与 `CodexToolBridge` 本体，不是探针自己的服务。
 *
 * 与产品路径唯一的差别：写给 app-server 的 `thread/start` / `thread/resume` 在途中被补上两格——
 * 线程级 `model_provider` 指到本机假模型（脚本化地让「模型」调用桥上的工具），以及
 * `ephemeral: true`（不在用户的 Codex 目录里留会话）。其余参数、进程环境、桥，都是产品代码给的。
 *
 * 用法（在仓库里，需要本机装有 codex）：
 *   pnpm exec tsx openspec/changes/topos-browser-automation/research/spike-engines/codex-06-product-bridge.mjs [场景...]
 * 场景：two-turns（缺省）、interrupt。
 */
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { REPO, callExec, sayDone, show, startSpyModel } from './lib.mjs';

const SRC = join(REPO, 'packages/topos-plugin-local-engines/src/providers');
const load = (file) => import(pathToFileURL(join(SRC, file)).href);
const { CodexHosts } = await load('codex-thread.ts');
const { CodexToolBridge } = await load('codex-tool-bridge.ts');
const { TOOL_BRIDGE_SERVER } = await load('tool-bridge.ts');

const PAGE = {
  name: 'page_open',
  description: 'Open a page and return its title.',
  inputSchema: {
    type: 'object',
    properties: { url: { type: 'string' } },
    required: ['url'],
    additionalProperties: false,
  },
  kind: 'fetch',
  presentation: { title: '打开页面', tone: 'blue', icon: 'globe' },
};

/** 假模型：这一轮还没见到工具输出就调一次桥上的工具，见到了就收尾。 */
let answered = 0;
const spy = await startSpyModel('codex-06-model', (body) => {
  const outputs = (Array.isArray(body.input) ? body.input : []).filter(
    (item) => item.type === 'custom_tool_call_output',
  ).length;
  if (outputs > answered) {
    answered = outputs;
    return sayDone();
  }
  return callExec(
    `try { text(JSON.stringify(await tools.mcp__${TOOL_BRIDGE_SERVER}__page_open({url:"http://127.0.0.1:9/"}))); } catch (e) { text("THROWN " + String(e)); }`,
  );
});

/** 写给 app-server 的线程请求原文（令牌打码后留作证据）。 */
const threadRequests = [];
const launches = [];

function withSpyModel(line) {
  const message = JSON.parse(line);
  if (message.method !== 'thread/start' && message.method !== 'thread/resume') {
    return line;
  }
  threadRequests.push(structuredClone(message));
  message.params = {
    ...message.params,
    ephemeral: true,
    config: { ...message.params.config, ...spy.config() },
  };
  return JSON.stringify(message);
}

/** 最小进程监督：真的起 codex，环境原样用产品代码给的那一份。 */
const supervisor = {
  async launch(options) {
    launches.push({ command: options.command, args: options.args, env: options.env });
    const child = spawn(options.command, options.args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child.stdout.on('data', options.stdout);
    child.stderr.on('data', options.stderr);
    const exited = new Promise((resolve) =>
      child.on('exit', (code, signal) => resolve({ code, ...(signal ? { signal } : {}) })),
    );
    return {
      exited,
      async write(data) {
        const lines = data
          .split('\n')
          .map((line) => (line.trim() === '' ? line : withSpyModel(line)));
        child.stdin.write(lines.join('\n'));
      },
      end: () => child.stdin.end(),
      async stop() {
        child.stdin.end();
        child.kill('SIGTERM');
        const timer = setTimeout(() => child.kill('SIGKILL'), 3000);
        await exited;
        clearTimeout(timer);
      },
    };
  },
  async dispose() {},
};

function portOf(label, answer) {
  const calls = [];
  return {
    label,
    calls,
    descriptors: async () => [PAGE],
    async invoke(name, input, { callId, signal }) {
      const call = { name, input, callId, signal };
      calls.push(call);
      return answer
        ? answer(call)
        : { content: [{ type: 'text', text: `PRODUCT_BRIDGE_OK ${label}` }], isError: false };
    },
  };
}

function turnOf(port, signal, events) {
  return {
    profile: {
      id: 'engine:codex',
      name: 'Codex',
      provider: 'codex',
      command: 'codex',
      enabled: true,
    },
    cwd: process.cwd(),
    prompt: 'go',
    sessionKey: 'spike-s6',
    access: { level: 'read-only' },
    tools: port,
    signal,
    sessionId: turnOf.sessionId,
    async emit(event) {
      events.push(event);
      if (event.kind === 'session') {
        turnOf.sessionId = event.sessionId;
      }
    },
  };
}

const masked = (value) =>
  JSON.parse(
    JSON.stringify(value, (key, inner) =>
      key === 'authorization' || key === 'url'
        ? String(inner).replace(/[\w-]{20,}/gu, (secret) => `***(${String(secret.length)})`)
        : inner,
    ),
  );

const toolEvents = (events) =>
  events
    .filter((event) => event.kind === 'tool' && event.phase !== 'progress')
    .map((event) => ({
      phase: event.phase,
      callId: event.callId,
      name: event.name,
      toolKind: event.toolKind,
      presentation: event.presentation,
      status: event.status,
    }));

const env = Object.fromEntries(
  Object.entries(process.env).filter((entry) => entry[1] !== undefined),
);
const bridge = new CodexToolBridge();
const hosts = new CodexHosts({ supervisor, env, toolBridge: bridge });
const scenarios = process.argv.slice(2);
const wanted = scenarios.length === 0 ? ['two-turns'] : scenarios;

try {
  if (wanted.includes('two-turns')) {
    const ports = [portOf('turn-1'), portOf('turn-2')];
    for (const port of ports) {
      const events = [];
      const result = await hosts.run(turnOf(port, new AbortController().signal, events));
      show(`${port.label} 结果`, { status: result.status, error: result.error });
      show(
        `${port.label} 端口收到`,
        port.calls.map(({ name, input, callId }) => ({ name, input, callId })),
      );
      show(`${port.label} 工具事件`, toolEvents(events));
    }
    show(
      '两轮各落各的端口',
      ports.map((port) => port.calls.length),
    );
    show('写给 app-server 的线程请求（产品代码原文，令牌与路径段打码）', masked(threadRequests));
    show(
      '进程环境里的免代理键',
      launches.map((launch) => ({ NO_PROXY: launch.env.NO_PROXY, no_proxy: launch.env.no_proxy })),
    );
  }
  if (wanted.includes('interrupt')) {
    let release;
    const port = portOf('hang', (call) => {
      show('挂住的调用到达', { callId: call.callId, aborted: call.signal.aborted });
      return new Promise((resolve) => {
        release = resolve;
        call.signal.addEventListener('abort', () => {
          show('端口的取消信号中止', { callId: call.callId });
          resolve({ content: [{ type: 'text', text: 'cancelled' }], isError: true });
        });
      });
    });
    const controller = new AbortController();
    const events = [];
    const running = hosts.run(turnOf(port, controller.signal, events));
    const started = Date.now();
    while (port.calls.length === 0 && Date.now() - started < 60000) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    controller.abort();
    const result = await running;
    show('中断后的结果', {
      status: result.status,
      aborted: port.calls.map((call) => call.signal.aborted),
    });
    release?.({ content: [{ type: 'text', text: 'late' }], isError: false });
  }
} finally {
  await hosts.dispose();
  await bridge.dispose();
  await spy.close();
  show('收场', { listening: bridge.listening });
}
