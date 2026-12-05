/**
 * 问题 2、3、6（不耗额度）：假模型经 exec 调用 topos_probe 的三个工具，观察 app-server 是否向宿主发征询、
 * 征询长什么样、哪些配置能免征询、工具服务这一侧拿到的线程标识，以及事件流里的条目形状。
 *
 * 宿主策略：只对 serverName === topos_probe 的 mcpServer/elicitation/request 回 accept，其余请求一律按
 * Topos 现状拒绝。环境变量 ANSWER=decline 时全部拒绝（对照）。
 *
 * 用法：node codex-03-approval.mjs [场景名...]
 */
import {
  Codex,
  callExec,
  completedItems,
  lastToolOutput,
  sayDone,
  show,
  startProbeServer,
  startSpyModel,
} from './lib.mjs';

const NAME = 'topos_probe';
const TOOLS = ['probe', 'probe_ro', 'probe_rw'];
const probe = await startProbeServer('codex-03-mcp');

// 每一轮：依次调三个工具（每个工具一次 exec），然后收尾。
const outputs = [];
const spy = await startSpyModel('codex-03-model', (body) => {
  const output = lastToolOutput(body);
  if (output !== undefined) {
    outputs.push(output);
  }
  const done = (Array.isArray(body.input) ? body.input : []).filter(
    (item) => item.type === 'custom_tool_call_output',
  ).length;
  const turnDone = done % TOOLS.length === 0 && output !== undefined;
  if (turnDone) {
    return sayDone();
  }
  const tool = TOOLS[done % TOOLS.length];
  return callExec(
    `try { text(JSON.stringify(await tools.mcp__${NAME}__${tool}({}))); } catch (e) { text("THROWN " + String(e)); }`,
  );
});

const server = (path, extra = {}) => ({
  mcp_servers: { [NAME]: { url: probe.url(path), ...extra } },
});
const FULL = { sandbox: 'danger-full-access', approvalPolicy: 'never' };
const ASK = { sandbox: 'workspace-write', approvalPolicy: 'on-request', approvalsReviewer: 'user' };
const AUTO = {
  sandbox: 'workspace-write',
  approvalPolicy: 'on-request',
  approvalsReviewer: 'auto_review',
};
const READ = { sandbox: 'read-only', approvalPolicy: 'never' };

const SCENARIOS = {
  // Topos 四档权限各自的 thread 参数（见 codex-params.ts）。
  'full-default': { thread: FULL, config: server('/mcp/full') },
  'ask-default': { thread: ASK, config: server('/mcp/ask') },
  'auto-default': { thread: AUTO, config: server('/mcp/auto') },
  'readonly-default': { thread: READ, config: server('/mcp/readonly') },
  // 免征询的候选配置。
  'ask-server-approve': {
    thread: ASK,
    config: server('/mcp/ask-approve', { default_tools_approval_mode: 'approve' }),
  },
  'ask-tool-approve': {
    thread: ASK,
    config: server('/mcp/ask-tool', { tools: { probe_rw: { approval_mode: 'approve' } } }),
  },
  'readonly-server-approve': {
    thread: READ,
    config: server('/mcp/readonly-approve', { default_tools_approval_mode: 'approve' }),
  },
  'auto-server-approve': {
    thread: AUTO,
    config: server('/mcp/auto-approve', { default_tools_approval_mode: 'approve' }),
  },
  // 线程级静态请求头：令牌与会话标识不进进程参数、不进环境变量。
  'ask-headers': {
    thread: ASK,
    config: server('/mcp/ask-headers', {
      default_tools_approval_mode: 'approve',
      http_headers: { 'x-topos-session': 'sess-123', authorization: 'Bearer probe-secret-token' },
    }),
  },
};

const wanted = process.argv.slice(2);
const names = wanted.length === 0 ? Object.keys(SCENARIOS) : wanted;
const answer = process.env.ANSWER ?? 'accept';
const codex = new Codex('codex-03-rpc', {
  env: { NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' },
  onServerRequest: (message) => {
    if (message.method === 'mcpServer/elicitation/request') {
      const allow = message.params.serverName === NAME && answer === 'accept';
      return { action: allow ? 'accept' : 'decline', content: allow ? {} : null, _meta: null };
    }
    if (message.method.endsWith('/requestApproval')) {
      return { decision: 'decline' };
    }
    return undefined;
  },
});

try {
  await codex.initialize();
  for (const name of names) {
    const scenario = SCENARIOS[name];
    const requestsBefore = codex.serverRequests.length;
    const probeBefore = probe.requests.length;
    const outputsBefore = outputs.length;
    let threadId;
    try {
      const started = await codex.request('thread/start', {
        cwd: process.cwd(),
        ephemeral: true,
        ...scenario.thread,
        config: { ...spy.config(), ...scenario.config },
      });
      threadId = started.thread.id;
    } catch (error) {
      show(`场景 ${name}`, { threadStartError: error.message });
      continue;
    }
    const { done } = await codex.turn(threadId, 'go', 90000);
    const requests = codex.serverRequests.slice(requestsBefore);
    const calls = probe.requests
      .slice(probeBefore)
      .filter((entry) => entry.rpc.some((r) => r.method === 'tools/call'));
    show(`场景 ${name}`, {
      threadId,
      turn: done?.params.turn.status ?? '超时',
      serverRequests: requests.map(
        (r) => `${r.method} → ${r.params.serverName ?? ''}/${r.params._meta?.tool_name ?? ''}`,
      ),
      toolOutputs: outputs
        .slice(outputsBefore)
        .map((text) => text.replace(/\s+/gu, ' ').slice(0, 160)),
      probeReceived: calls.map((entry) => ({
        path: entry.path,
        tool: entry.rpc[0].tool,
        // 完整 _meta 只在第一个场景的第一次调用打印，其余只列键名。
        _meta:
          name === names[0] && entry === calls[0]
            ? entry.rpc[0]._meta
            : Object.keys(entry.rpc[0]._meta ?? {}).join(','),
        threadMatches: entry.rpc[0]._meta?.threadId === threadId,
        extraHeaders: Object.fromEntries(
          Object.entries(entry.headers).filter(([key]) => /^(x-|authorization)/u.test(key)),
        ),
      })),
    });
    if (requests.length > 0) {
      show(`场景 ${name} 的第一条征询原文`, requests[0]);
    }
    const items = completedItems(codex, threadId).filter((item) => item.type !== 'userMessage');
    show(
      `场景 ${name} 的条目类型`,
      items.map(
        (item) => `${item.type}${item.tool ? `:${item.server}/${item.tool}:${item.status}` : ''}`,
      ),
    );
    const mcpItem = items.find((item) => item.type === 'mcpToolCall');
    if (mcpItem && name === names[0]) {
      show('mcpToolCall 条目原文', mcpItem);
    }
  }
  const first = codex.notifications.find(
    (m) => m.method === 'item/started' && m.params.item.type === 'mcpToolCall',
  );
  if (first) {
    show('item/started（mcpToolCall）通知原文', first);
  }
} finally {
  show('退出', await codex.stop());
  await probe.close();
  await spy.close();
}
