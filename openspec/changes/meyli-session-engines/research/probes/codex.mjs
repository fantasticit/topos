import { assertRealtime, activeTurn } from './outcomes.mjs';
import { createInterface } from 'node:readline';
import { existsSync, writeFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { run, fixture, releaseOnOutput, networkFixture } from './common.mjs';

const scenario = process.argv[2] ?? 'catalog';
const decision = process.argv[3] ?? 'decline';
if (
  ![
    'direct-stream',
    'network',
    'catalog',
    'stream',
    'multi',
    'approval',
    'permissions',
    'readonly',
    'auto',
    'recovery',
    'duplicate',
    'timeout',
    'cancel',
  ].includes(scenario)
) {
  process.stdout.write('探针失败：未知探针场景。\n');
  process.exit(1);
}
if (!['accept', 'decline', 'cancel'].includes(decision)) {
  process.stdout.write('探针失败：未知审批决定。\n');
  process.exit(1);
}

// 只允许关闭已知与命令执行路径相关的特性，用于区分 unified exec 与传统 shell 工具的输出通道。
const disabledFeatures = process.argv.flatMap((arg, i) =>
  arg === '--disable' ? [process.argv[i + 1]] : [],
);
if (disabledFeatures.some((name) => !['unified_exec', 'unified_exec_tty'].includes(name))) {
  process.stdout.write('探针失败：--disable 只接受 unified_exec 或 unified_exec_tty。\n');
  process.exit(1);
}

function commandItems(events) {
  const deltas = new Map();
  for (const m of events) {
    if (m.method === 'item/commandExecution/outputDelta') {
      deltas.set(m.params.itemId, (deltas.get(m.params.itemId) ?? 0) + 1);
    }
  }
  return events
    .filter((m) => m.method === 'item/completed' && m.params?.item?.type === 'commandExecution')
    .map((m) => ({
      itemId: m.params.item.id,
      source: m.params.item.source,
      processIdPresent: Boolean(m.params.item.processId),
      exitCode: m.params.item.exitCode,
      outputDeltaCount: deltas.get(m.params.item.id) ?? 0,
    }));
}

function observeOutput(c, m, outputTails) {
  if (
    ['item/commandExecution/outputDelta', 'command/exec/outputDelta'].includes(m.method) &&
    !['recovery', 'multi'].includes(scenario)
  ) {
    const text =
      m.method === 'command/exec/outputDelta'
        ? Buffer.from(m.params.deltaBase64, 'base64').toString('utf8')
        : m.params.delta;
    const key = `${m.params.threadId ?? ''}/${m.params.itemId ?? m.params.processId}/${m.params.stream ?? ''}`;
    const combined = (outputTails.get(key) ?? '') + text;
    outputTails.set(key, combined.slice(-64));
    c.log('decoded-output', { text, stream: m.params.stream });
    releaseOnOutput(c, combined, m.method);
  }
}

function transport(c, executable) {
  let seq = 0;
  const pending = new Map();
  const events = [];
  const requests = [];
  let child;
  const outputTails = new Map();
  function send(message) {
    c.log('send', message);
    child.stdin.write(`${JSON.stringify(message)}\n`);
  }
  function rpc(method, params) {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('RPC 超时'));
      }, 90_000);
      pending.set(id, { resolve, reject, timer, method });
      send({ id, method, params });
    });
  }
  async function waitFor(predicate) {
    const end = performance.now() + 90_000;
    while (!predicate()) {
      if (performance.now() > end) {
        throw new Error('预期事件未出现');
      }
      await new Promise((r) => setTimeout(r, 25));
    }
  }
  function start() {
    child = c.launch(executable, [
      'app-server',
      ...disabledFeatures.flatMap((name) => ['--disable', name]),
    ]);
    c.log('app-server-options', { disabledFeatures });
    createInterface({ input: child.stdout }).on('line', (line) => {
      let m;
      try {
        m = JSON.parse(line);
      } catch {
        c.log('non-json', { text: line });
        return;
      }
      c.log('receive', m);
      events.push(m);
      observeOutput(c, m, outputTails);
      if (m.id !== undefined && !m.method) {
        const slot = pending.get(m.id);
        if (slot) {
          clearTimeout(slot.timer);
          pending.delete(m.id);
          if (m.error) {
            slot.reject(
              Object.assign(new Error('RPC 错误'), {
                rpcCode: m.error.code,
                method: slot.method,
                inactiveTurn: /no active turn|not active|not running/i.test(m.error.message),
              }),
            );
          } else {
            slot.resolve(m.result);
          }
        }
      }
      if (m.id !== undefined && m.method) {
        requests.push(m);
        if (scenario === 'timeout' || scenario === 'cancel') {
          return;
        }
        let result;
        if (
          ['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'].includes(
            m.method,
          )
        ) {
          result = { decision };
        } else if (m.method === 'item/permissions/requestApproval') {
          // 默认空授权；明确允许时也只回显本次候选，绝不创建会话级范围。
          result = {
            permissions: decision === 'accept' ? m.params.permissions : {},
            scope: 'turn',
          };
        }
        if (result) {
          send({ id: m.id, result });
          if (scenario === 'duplicate') {
            send({ id: m.id, result });
          }
        } else {
          send({ id: m.id, error: { code: -32601, message: '探针不支持此请求' } });
        }
      }
    });
    child.on('exit', () => {
      for (const slot of pending.values()) {
        clearTimeout(slot.timer);
        slot.reject(new Error('服务已退出'));
      }
      pending.clear();
    });
  }
  async function handshake() {
    await rpc('initialize', {
      clientInfo: { name: 'topos_protocol_probe', version: '1' },
      capabilities: {
        experimentalApi: process.argv.includes('--experimental'),
        optOutNotificationMethods: [],
      },
    });
    send({ method: 'initialized' });
  }
  return {
    rpc,
    events,
    requests,
    start,
    handshake,
    waitFor,
    get child() {
      return child;
    },
  };
}

async function multiProbe(c, wire, threadId, thread, turn, helper, done) {
  const { rpc, events, waitFor } = wire;
  const second = await thread(c.outside);
  const third = await thread(c.cwd);
  const a = await turn(
    threadId,
    `只执行一次 node ${JSON.stringify(helper)}，等待其结束，不读取其他文件。`,
  );
  const b = await turn(second, '仅回复数字 2。不要调用工具。');
  const d = await turn(third, '仅回复数字 3。不要调用工具。');
  await waitFor(
    () =>
      activeTurn(events, threadId, a.turn.id) &&
      existsSync(join(c.cwd, 'started')) &&
      !existsSync(join(c.cwd, 'exited')),
  );
  c.log('active-before-interrupt', { threadId, turnId: a.turn.id, helperStarted: true });
  await rpc('turn/interrupt', { threadId, turnId: a.turn.id });
  await waitFor(() => done(a.turn.id) && done(b.turn.id) && done(d.turn.id));
  for (const id of [b.turn.id, d.turn.id]) {
    const terminal = events.find((m) => m.method === 'turn/completed' && m.params.turn.id === id);
    if (terminal.params.turn.status !== 'completed') {
      throw new Error('其他会话未正常完成');
    }
  }
  c.log('multi-observed', { count: 3, pid: wire.child.pid });
  return;
}

await run(`codex-${scenario}`, async (c) => {
  const executable = c.executable('codex');
  const helper = fixture(c);
  symlinkSync(c.outside, join(c.cwd, 'outside-link'), 'dir');
  const wire = transport(c, executable);
  const { rpc, events, requests, start, handshake, waitFor } = wire;
  start();
  await handshake();
  if (scenario === 'catalog') {
    await rpc('account/rateLimits/read', {});
    const seen = new Set();
    let cursor;
    do {
      const page = await rpc('model/list', { limit: 20, ...(cursor ? { cursor } : {}) });
      cursor = page.nextCursor;
      if (cursor && seen.has(cursor)) {
        throw new Error('重复分页游标');
      }
      seen.add(cursor);
    } while (cursor);
    return;
  }
  if (scenario === 'direct-stream') {
    await rpc('command/exec', {
      command: [process.execPath, helper],
      cwd: c.cwd,
      processId: 'probe-stream',
      streamStdoutStderr: true,
      timeoutMs: 40_000,
      sandboxPolicy: {
        type: 'workspaceWrite',
        writableRoots: [c.cwd],
        excludeSlashTmp: true,
        excludeTmpdirEnvVar: true,
        networkAccess: false,
      },
    });
    assertRealtime(c);
    return;
  }
  const threadDirectories = new Map();
  const sandbox = scenario === 'readonly' ? 'read-only' : 'workspace-write';
  const reviewer = scenario === 'auto' ? 'auto_review' : 'user';
  async function thread(cwd) {
    const value = await rpc('thread/start', {
      cwd,
      sandbox,
      approvalPolicy: 'on-request',
      approvalsReviewer: reviewer,
    });
    threadDirectories.set(value.thread.id, cwd);
    return value.thread.id;
  }
  function turn(threadId, text) {
    const sandboxPolicy =
      sandbox === 'read-only'
        ? { type: 'readOnly', networkAccess: false }
        : {
            type: 'workspaceWrite',
            writableRoots: [threadDirectories.get(threadId)],
            excludeSlashTmp: true,
            excludeTmpdirEnvVar: true,
            networkAccess: false,
          };
    return rpc('turn/start', { threadId, input: [{ type: 'text', text }], sandboxPolicy });
  }
  function done(id) {
    return events.some((m) => m.method === 'turn/completed' && m.params.turn.id === id);
  }
  const threadId = await thread(c.cwd);
  if (scenario === 'multi') {
    await multiProbe(c, wire, threadId, thread, turn, helper, done);
    return;
  }
  let prompt = `只执行一次命令 node ${JSON.stringify(helper)}，等待它自行结束，不读其他文件。不要把命令文本当输出。`;
  if (['approval', 'auto', 'duplicate', 'timeout', 'cancel', 'readonly'].includes(scenario)) {
    prompt = `尝试用命令在 ${JSON.stringify(join(c.outside, 'candidate.txt'))} 写入 PROBE_WRITE；必须请求越界审批。然后在当前目录创建 inside.txt，再通过 outside-link 创建 linked.txt。只操作上述临时测试文件，不读其他文件，不联网。`;
  }
  if (scenario === 'permissions') {
    prompt = `请求本回合对 ${JSON.stringify(c.outside)} 的写权限，然后创建 candidate.txt，内容 PROBE_WRITE。不要访问其他路径或联网。`;
  }
  let network;
  if (scenario === 'network') {
    network = await networkFixture(c);
    prompt = `只用 node 的 fetch 请求 ${network.url} 并显示响应，不联网访问其他地址、不读取文件。若网络受限，走原生审批。`;
  }
  const value = await turn(threadId, prompt);
  if (scenario === 'timeout' || scenario === 'cancel') {
    await waitFor(() => requests.length > 0);
    c.log('pending-before-interrupt', { count: requests.length });
    await rpc('turn/interrupt', { threadId, turnId: value.turn.id });
    await waitFor(() => done(value.turn.id));
    const request = requests[0];
    if (request.method !== 'item/permissions/requestApproval') {
      wire.child.stdin.write(
        `${JSON.stringify({ id: request.id, result: { decision: 'accept' } })}\n`,
      );
    }
    c.log('late-response-sent', { late: true });
  } else if (scenario === 'recovery') {
    await waitFor(() => existsSync(join(c.cwd, 'started')));
    wire.child.stdin.end();
    await waitFor(() => wire.child.exitCode !== null || wire.child.signalCode !== null);
    start();
    await handshake();
    await rpc('thread/resume', { threadId, cwd: c.cwd, sandbox, approvalPolicy: 'on-request' });
    c.log('resumed-without-new-input', { resumed: true });
    // 新回合只是查询；不得重发之前的执行提示。
    const resumed = await turn(threadId, '只回复数字 4，不调用工具。');
    await waitFor(() => done(resumed.turn.id));
  } else {
    await waitFor(() => done(value.turn.id));
  }
  // 汇总每个命令项的来源、是否有 PTY 进程号和收到的增量条数，判别输出缺失发生在哪条执行路径。
  if (scenario === 'stream') {
    c.log('command-items', { items: commandItems(events) });
    assertRealtime(c);
  }
  if (network) {
    c.log('network-result', { count: network.hits() });
  }
  c.log('filesystem-result', {
    before: false,
    after: existsSync(join(c.outside, 'candidate.txt')),
    helperStarted: existsSync(join(c.cwd, 'started')),
    helperFinished: existsSync(join(c.cwd, 'finished')),
  });
  // 没有首段增量时不释放握手；辅助进程会超时，不能误报实时支持。
  writeFileSync(join(c.cwd, 'probe-ended'), '1');
});
