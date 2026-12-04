/**
 * 真实模型的一轮（消耗额度，每次只跑一轮）：验证真实供应方下模型看得见、调得动线程级下发的工具，
 * 并记录征询、事件流条目与工具服务收到的 _meta。
 *
 * 用法：node codex-05-real-turn.mjs <ask|auto|full|readonly> [probe|probe_ro|probe_rw] [approve]
 *   第三个参数给 approve 时下发 default_tools_approval_mode = "approve"。
 */
import { Codex, completedItems, mcpStartup, show, startProbeServer } from './lib.mjs';

const NAME = 'topos_probe';
const TIERS = {
  full: { sandbox: 'danger-full-access', approvalPolicy: 'never' },
  ask: { sandbox: 'workspace-write', approvalPolicy: 'on-request', approvalsReviewer: 'user' },
  auto: {
    sandbox: 'workspace-write',
    approvalPolicy: 'on-request',
    approvalsReviewer: 'auto_review',
  },
  readonly: { sandbox: 'read-only', approvalPolicy: 'never' },
};
const tier = process.argv[2] ?? 'ask';
const tool = process.argv[3] ?? 'probe';
const approve = process.argv[4] === 'approve';

const probe = await startProbeServer(`codex-05-${tier}-mcp`);
const codex = new Codex(`codex-05-${tier}-rpc`, {
  env: { NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' },
  onServerRequest: (message) => {
    if (message.method === 'mcpServer/elicitation/request') {
      const allow = message.params.serverName === NAME;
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
  const started = await codex.request('thread/start', {
    cwd: process.cwd(),
    ephemeral: true,
    ...TIERS[tier],
    config: {
      mcp_servers: {
        [NAME]: {
          url: probe.url(`/mcp/real-${tier}`),
          ...(approve ? { default_tools_approval_mode: 'approve' } : {}),
        },
      },
    },
  });
  const threadId = started.thread.id;
  await codex.waitFor(
    (m) =>
      m.method === 'mcpServer/startupStatus/updated' &&
      m.params.name === NAME &&
      m.params.status !== 'starting',
    20000,
  );
  show('启动状态', mcpStartup(codex, NAME));
  const { done } = await codex.turn(
    threadId,
    `调用 ${NAME} 这个 MCP 服务的 ${tool} 工具一次（不带参数），然后只回复「完成」。`,
    180000,
  );
  show('轮次', {
    model: started.model,
    status: done?.params.turn.status ?? '超时',
    error: done?.params.turn.error ?? null,
  });
  show(
    'error 通知',
    codex.notifications.filter((m) => m.method === 'error').map((m) => m.params),
  );
  show('宿主收到的服务端请求', codex.serverRequests);
  const items = completedItems(codex, threadId);
  show(
    '条目',
    items.map((item) =>
      item.type === 'mcpToolCall' || item.type === 'agentMessage'
        ? item
        : { type: item.type, id: item.id },
    ),
  );
  show(
    '自动审查通知',
    codex.notifications
      .filter((m) => m.method.includes('autoApprovalReview') || m.method === 'guardianWarning')
      .map((m) => ({ method: m.method, params: m.params })),
  );
  show(
    '工具服务收到的 tools/call',
    probe.requests
      .filter((entry) => entry.rpc.some((r) => r.method === 'tools/call'))
      .map((entry) => ({ path: entry.path, headers: entry.headers, rpc: entry.rpc })),
  );
  show(
    '通知方法计数',
    Object.fromEntries(
      [...new Set(codex.notifications.map((m) => m.method))].map((method) => [
        method,
        codex.notifications.filter((m) => m.method === method).length,
      ]),
    ),
  );
} finally {
  show('退出', await codex.stop());
  await probe.close();
}
