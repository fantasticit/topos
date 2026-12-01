import { failureReason } from './outcomes.mjs';
import { createServer } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  appendFileSync,
  rmSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

export const research = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const repo = resolve(research, '../../../..');
const safe = new Set(
  'allow deny accept decline cancel cancelled acceptForSession turn session default auto plan dontAsk acceptEdits bypassPermissions read-only workspace-write danger-full-access user auto_review allowed allowed_warning rejected five_hour seven_day seven_day_opus seven_day_sonnet overage text tool_progress tool_use_summary task_started task_notification task_progress task_updated local_bash agent userShell unifiedExecStartup unifiedExecInteraction unified_exec unified_exec_tty stream_event assistant user result system rate_limit_event success error interrupted completed inProgress commandExecution fileChange message_start message_stop content_block_start content_block_stop content_block_delta message_delta input_json_delta text_delta thinking_delta Bash Read Write Edit'.split(
    ' ',
  ),
);
for (const value of [
  'Error',
  'TypeError',
  'AbortError',
  'AssertionError',
  'RPC 超时',
  'RPC 错误',
  '服务已退出',
  '预期事件未出现',
  '重复分页游标',
  '本机 CLI 不存在',
  '版本读取失败',
]) {
  safe.add(value);
}
const fields = new Set(
  JSON.parse(readFileSync(new URL('./protocol-fields.json', import.meta.url), 'utf8')),
);
for (const value of [
  'helperStarted',
  'helperFinished',
  'helperExited',
  'firstWritten',
  'observed',
  'requested',
  'expectedCancellation',
  'callbacks',
  'permissionMode',
  'exitObserved',
  'stdout',
  'stderr',
  'disabledFeatures',
  'processIdPresent',
  'outputDeltaCount',
  'items',
  'task_id',
  'task_type',
  'is_backgrounded',
  'total_bytes',
  'truncated',
  'polls',
  'available',
]) {
  fields.add(value);
}
const methods = new Set([
  'initialize',
  'initialized',
  'thread/start',
  'thread/resume',
  'turn/start',
  'turn/interrupt',
  'model/list',
  'account/rateLimits/read',
  'account/rateLimits/updated',
  'thread/started',
  'turn/started',
  'turn/completed',
  'item/started',
  'item/completed',
  'item/commandExecution/outputDelta',
  'item/fileChange/outputDelta',
  'item/agentMessage/delta',
  'item/commandExecution/requestApproval',
  'item/fileChange/requestApproval',
  'item/permissions/requestApproval',
  'serverRequest/resolved',
  'item/commandExecution/terminalInteraction',
  'command/exec',
  'command/exec/outputDelta',
]);
function isErrorCode(key, value) {
  return key === 'code' && /^ERR_[A-Z_]+$/.test(value);
}

export function sanitizer() {
  const ids = new Map();
  function clean(v, key = '') {
    if (/account|email|user_?name|token|secret|authorization/i.test(key) && !/tokens$/.test(key)) {
      return '[redacted]';
    }
    if (v === null || typeof v === 'boolean' || typeof v === 'number') {
      return v;
    }
    if (typeof v === 'string') {
      if (/account|email|user_?name|token|secret|authorization/i.test(key)) {
        return '[redacted]';
      }
      if (/^(id|.*[Ii]d|.*_id|uuid)$/.test(key)) {
        if (!ids.has(v)) {
          ids.set(v, `opaque-${ids.size + 1}`);
        }
        return ids.get(v);
      }
      if (isErrorCode(key, v)) {
        return v;
      }
      if (key === 'sha256' && /^[a-f0-9]{64}$/.test(v)) {
        return v;
      }
      if (key === 'method' && methods.has(v)) {
        return v;
      }
      if (safe.has(v)) {
        return v;
      }
      if (/^(resets_at|observedAt)$/.test(key) && /^\d{4}-\d\d-\d\dT[\d:.+Z-]+$/.test(v)) {
        return v;
      }
      return {
        redacted: true,
        length: v.length,
        firstMarker: v.includes('PROBE_FIRST'),
        secondMarker: v.includes('PROBE_SECOND'),
      };
    }
    if (Array.isArray(v)) {
      return v.map((x) => clean(x, key));
    }
    if (typeof v === 'object') {
      return Object.fromEntries(
        Object.entries(v).map(([k, x]) => [
          // 映射表的键也可能是模型、路径或账号；只保留协议字段形式。
          fields.has(k) ? k : `field-${createHash('sha256').update(k).digest('hex').slice(0, 12)}`,
          clean(x, k),
        ]),
      );
    }
    return '[unsupported]';
  }
  return clean;
}

export function context(label) {
  if (process.platform === 'win32') {
    throw new Error('Windows 进程树回收尚未核实，拒绝运行此 POSIX 探针');
  }
  const root = mkdtempSync(join(tmpdir(), 'engine-probe-'));
  const cwd = join(root, 'workspace');
  const outside = join(root, 'outside');
  mkdirSync(cwd);
  mkdirSync(outside);
  const clean = sanitizer();
  mkdirSync(join(research, 'recordings'), { recursive: true });
  const target = join(research, 'recordings', `${label}-${Date.now()}.jsonl`);
  writeFileSync(target, '', { mode: 0o600, flag: 'wx' });
  const children = new Set();
  const externalExits = new Set();
  const cleaners = [];
  let firstOutput = false;
  const started = performance.now();
  let closed = false;
  function log(event, data = {}) {
    appendFileSync(
      target,
      `${JSON.stringify({ schemaVersion: 2, event, ms: Math.round(performance.now() - started), data: clean(data) })}\n`,
    );
  }
  function launch(command, args, options = {}) {
    const child = spawn(command, args, {
      ...options,
      cwd: options.cwd ?? cwd,
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    children.add(child);
    child.on('error', (e) => log('process-error', { name: e.name }));
    child.on('exit', (code, signal) => log('process-exit', { pid: child.pid, code, signal }));
    child.stderr?.on('data', (b) => log('stderr', { text: b.toString() }));
    log('spawn', { pid: child.pid, command, args });
    return child;
  }
  async function cleanup() {
    if (closed) {
      return;
    }
    closed = true;
    for (const clean of cleaners) {
      try {
        await clean();
      } catch (e) {
        log('cleanup-error', { name: e.name });
      }
    }
    for (const child of children) {
      // 即使父进程已退出，也回收仍属于该进程组的后代。
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        /* 进程组可能已经退出。 */
      }
    }
    await new Promise((r) => setTimeout(r, 250));
    for (const child of children) {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        /* 进程组可能已经退出。 */
      }
    }
    rmSync(root, { recursive: true, force: true });
    log('cleanup', { groups: children.size, workspaceRemoved: !existsSync(root) });
  }
  const deadline = setTimeout(() => {
    log('deadline');
    process.stdout.write(`探针失败 [${label}]：整体截止时间已到；录制 ${basename(target)}\n`);
    void cleanup().then(() => process.exit(2));
  }, 180_000);
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => void cleanup().then(() => process.exit(130)));
  }
  function executable(name) {
    const result = spawnSync('/usr/bin/which', [name], { encoding: 'utf8' });
    const path = result.stdout?.trim();
    if (result.status !== 0 || !path) {
      throw new Error('本机 CLI 不存在');
    }
    const version = spawnSync(path, ['--version'], { encoding: 'utf8' });
    if (version.status !== 0) {
      throw new Error('版本读取失败');
    }
    log('executable', {
      command: name,
      version: version.stdout.trim(),
      sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
    });
    // 版本和摘要是非个人信息，另存为固定字段。
    appendFileSync(
      target,
      `${JSON.stringify({ event: 'version', cli: name, version: version.stdout.trim().replace(/[^\w. ()-]/g, ''), sha256: createHash('sha256').update(readFileSync(path)).digest('hex'), platform: process.platform, arch: process.arch })}\n`,
    );
    return path;
  }
  return {
    root,
    cwd,
    outside,
    log,
    launch,
    executable,
    target,
    trackExit(promise) {
      const state = { done: false };
      externalExits.add(state);
      promise.then(
        () => {
          state.done = true;
        },
        () => {
          state.done = true;
        },
      );
    },
    firstOutputObserved: () => firstOutput,
    markFirstOutput() {
      firstOutput = true;
    },
    async waitForExit() {
      const limit = performance.now() + 5000;
      while (
        [...children].some((child) => child.exitCode === null && child.signalCode === null) ||
        [...externalExits].some((state) => !state.done)
      ) {
        if (performance.now() > limit) {
          throw new Error('取消后进程未退出');
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      log('exit-confirmed', { exitObserved: true });
    },
    onCleanup(fn) {
      cleaners.push(fn);
    },
    async close() {
      clearTimeout(deadline);
      await cleanup();
    },
  };
}

export function fixture(c) {
  const path = join(c.cwd, 'emit.cjs');
  writeFileSync(
    path,
    `const fs=require('node:fs'),path=require('node:path');\nprocess.on('exit',()=>fs.writeFileSync(path.join(__dirname,'exited'),'1'));fs.writeFileSync(path.join(__dirname,'helper-pid'),String(process.pid));fs.writeFileSync(path.join(__dirname,'started'),'1');\nfs.writeFileSync(path.join(__dirname,'first-written'),'1');console.log('PROBE_FIRST');console.error('PROBE_FIRST_ERR');\nconst tick=setInterval(()=>{if(fs.existsSync(path.join(__dirname,'release'))){clearInterval(tick);console.log('PROBE_SECOND');console.error('PROBE_SECOND_ERR');fs.writeFileSync(path.join(__dirname,'finished'),'1')}},50);\nsetTimeout(()=>{clearInterval(tick);process.exit(3)},30000).unref();\n`,
  );
  let previous;
  const monitor = setInterval(() => {
    const state = Object.fromEntries(
      ['started', 'first-written', 'finished', 'exited'].map((name) => [
        name,
        existsSync(join(c.cwd, name)),
      ]),
    );
    if (JSON.stringify(state) !== previous) {
      previous = JSON.stringify(state);
      c.log('helper-state', {
        helperStarted: state.started,
        firstWritten: state['first-written'],
        helperFinished: state.finished,
        helperExited: state.exited,
      });
    }
  }, 25);
  c.onCleanup(() => clearInterval(monitor));
  return path;
}

export function releaseOnOutput(c, text, channel) {
  if (
    text.includes('PROBE_FIRST') &&
    existsSync(join(c.cwd, 'started')) &&
    !existsSync(join(c.cwd, 'finished')) &&
    !existsSync(join(c.cwd, 'exited'))
  ) {
    try {
      process.kill(Number(readFileSync(join(c.cwd, 'helper-pid'), 'utf8')), 0);
    } catch {
      return false;
    }
    c.markFirstOutput();
    c.log('first-before-exit', { channel, helperFinished: false });
    writeFileSync(join(c.cwd, 'release'), '1');
    return true;
  }
  return false;
}

export async function run(label, body) {
  let c;
  try {
    c = context(label);
    await body(c);
  } catch (e) {
    c?.log('probe-error', {
      name: e.name,
      code: e.code,
      rpcCode: e.rpcCode,
      method: e.method,
      inactiveTurn: e.inactiveTurn,
      message: e.message,
    });
    process.stdout.write(
      `探针失败 [${label}]：${failureReason(e)}；录制 ${c ? basename(c.target) : '未创建'}\n`,
    );
    process.exitCode = 1;
  } finally {
    await c?.close();
  }
}

export async function networkFixture(c) {
  let count = 0;
  const server = createServer((request, response) => {
    count += 1;
    c.log('network-received', { count });
    response.end('PROBE_NETWORK');
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  c.onCleanup(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  );
  return { url: `http://127.0.0.1:${server.address().port}`, hits: () => count };
}
