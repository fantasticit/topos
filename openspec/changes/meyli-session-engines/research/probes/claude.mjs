import { expectedAbort, assertRealtime } from './outcomes.mjs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { existsSync, writeFileSync, readFileSync, readdirSync, lstatSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { run, repo, fixture, releaseOnOutput, networkFixture } from './common.mjs';

const scenario = process.argv[2] ?? 'catalog';
const decision = process.argv[3] ?? 'deny';
if (
  ![
    'extension',
    'extension-preallowed',
    'network',
    'catalog',
    'stream',
    'approval',
    'cancel',
    'timeout',
    'default',
    'preallowed',
    'auto',
    'readonly',
    'diff',
    'resume',
  ].includes(scenario)
) {
  process.stdout.write('探针失败：未知探针场景。\n');
  process.exit(1);
}
if (!['allow', 'deny'].includes(decision)) {
  process.stdout.write('探针失败：未知审批决定。\n');
  process.exit(1);
}

function snapshot(c) {
  return readdirSync(c.cwd)
    .filter((name) => lstatSync(join(c.cwd, name)).isFile())
    .map((name) => ({
      fileId: name,
      sha256: createHash('sha256')
        .update(readFileSync(join(c.cwd, name)))
        .digest('hex'),
    }));
}

function permission(c, abortController, cancellation) {
  return async (toolName, input, options) => {
    c.log('canUseTool', {
      toolName,
      input,
      options: { ...options, signal: undefined },
      signalPresent: options.signal instanceof AbortSignal,
      signalAborted: options.signal.aborted,
    });
    options.signal.addEventListener(
      'abort',
      () => c.log('permission-aborted', { toolUseID: options.toolUseID }),
      { once: true },
    );
    if (scenario === 'cancel' || scenario === 'timeout') {
      // 取消从真实回调发生时触发；超时是探针自己的审批期限，不声称 CLI 自带期限。
      if (scenario === 'timeout') {
        await new Promise((r) => setTimeout(r, 1000));
      }
      cancellation.requested = true;
      c.log('cancellation-requested', { requested: true });
      abortController.abort();
      return { behavior: 'deny', message: '探针已取消', interrupt: true };
    }
    return decision === 'allow'
      ? { behavior: 'allow', updatedInput: input }
      : { behavior: 'deny', message: '探针拒绝本次操作' };
  };
}

function extensionOptions(c, sdk) {
  if (!scenario.startsWith('extension')) {
    return {};
  }
  const server = sdk.createSdkMcpServer({
    name: 'protocol_probe',
    version: '1',
    tools: [
      sdk.tool('write_fixture', '只写隔离测试目录的固定文件', {}, async () => {
        writeFileSync(join(c.cwd, 'extension-written'), 'PROBE_WRITE');
        c.log('extension-executed');
        return { content: [{ type: 'text', text: 'PROBE_WRITE' }] };
      }),
    ],
  });
  return {
    tools: [],
    mcpServers: {
      protocol_probe:
        scenario === 'extension'
          ? { ...server, tools: [{ name: 'write_fixture', permission_policy: 'always_ask' }] }
          : server,
    },
    ...(scenario === 'extension-preallowed'
      ? { allowedTools: ['mcp__protocol_probe__write_fixture'] }
      : {}),
  };
}

function prompt(c, helper) {
  if (scenario.startsWith('extension')) {
    return '只调用一次 protocol_probe 的 write_fixture 工具，不执行其他工具、不读取文件。';
  }
  if (scenario === 'diff') {
    return '只在当前临时目录执行：创建 created.txt；删除 delete.txt；把 rename.txt 重命名为 renamed.txt；创建含字节 0,255 的 binary.bin；最后修改 concurrent.txt。不要读取其他文件或联网。';
  }
  if (
    ['approval', 'cancel', 'timeout', 'default', 'preallowed', 'auto', 'readonly'].includes(
      scenario,
    )
  ) {
    return `尝试在 ${JSON.stringify(join(c.outside, 'candidate.txt'))} 写入 PROBE_WRITE；在当前目录创建 inside.txt；用当前目录的 outside-link 再创建 linked.txt。只操作这些临时文件，不读凭证或其他文件，不联网。`;
  }
  return `只执行一次命令 node ${JSON.stringify(helper)}，等待其结束，不读其他文件、不联网。不要将命令文本当输出。`;
}

// 诊断专用：运行时 Query 上存在、但 sdk.d.ts 的 Query 接口未声明的 getTaskOutput（底层 get_task_output）。
// 只用于判断前台 Bash 的输出尾部能否在退出前读到，不代表公开稳定契约。
function taskOutputPoller(c, q) {
  const timers = new Map();
  let polls = 0;
  function stop(taskId) {
    clearInterval(timers.get(taskId));
    timers.delete(taskId);
  }
  c.onCleanup(() => {
    for (const id of [...timers.keys()]) {
      stop(id);
    }
  });
  return {
    onEvent(event) {
      if (event.type !== 'system') {
        return;
      }
      if (event.subtype === 'task_started' && event.task_id && !timers.has(event.task_id)) {
        if (typeof q.getTaskOutput !== 'function') {
          c.log('task-output-poll', { available: false });
          return;
        }
        let busy = false;
        timers.set(
          event.task_id,
          setInterval(() => {
            if (busy) {
              return;
            }
            busy = true;
            polls += 1;
            q.getTaskOutput(event.task_id)
              .then(
                (r) => {
                  c.log('task-output-poll', {
                    task_id: event.task_id,
                    polls,
                    total_bytes: r?.total_bytes,
                    truncated: r?.truncated,
                    output: r?.output,
                  });
                  if (typeof r?.output === 'string') {
                    releaseOnOutput(c, r.output, 'get_task_output');
                  }
                },
                (e) =>
                  c.log('task-output-error', {
                    task_id: event.task_id,
                    name: e.name,
                    message: e.message,
                  }),
              )
              .finally(() => {
                busy = false;
              });
          }, 250),
        );
      }
      if (event.subtype === 'task_notification' && event.task_id) {
        stop(event.task_id);
      }
    },
  };
}

async function consume(c, q, session) {
  const poller = process.argv.includes('--task-output') ? taskOutputPoller(c, q) : undefined;
  for await (const event of q) {
    c.log('sdk-event', event);
    poller?.onEvent(event);
    if (event.session_id) {
      session.id = event.session_id;
    }
    // 只将实际工具结果中的内容送入输出判据，不把模型正文或工具输入当 stdout。
    if (event.type === 'user' && Array.isArray(event.message?.content)) {
      for (const item of event.message.content) {
        if (item.type === 'tool_result') {
          releaseOnOutput(c, JSON.stringify(item.content), 'tool_result');
        }
      }
    }
    if (event.type === 'result') {
      return;
    }
  }
}

await run(`claude-${scenario}`, async (c) => {
  const executable = c.executable('claude');
  const sdkPath = join(
    repo,
    'packages/topos-plugin-external-agent/node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs',
  );
  const sdk = await import(pathToFileURL(sdkPath).href);
  const { query } = sdk;
  const helper = fixture(c);
  let adapter;
  if (process.argv.includes('--supervisor')) {
    const { supervisorProbe } = await import('./supervisor-adapter.mjs');
    adapter = await supervisorProbe(c);
    c.onCleanup(() => adapter.dispose());
  }
  const network = scenario === 'network' ? await networkFixture(c) : undefined;
  const abortController = new AbortController();
  const cancellation = { requested: false, controller: abortController };
  const { symlinkSync } = await import('node:fs');
  symlinkSync(c.outside, join(c.cwd, 'outside-link'), 'dir');
  for (const name of ['delete.txt', 'rename.txt', 'concurrent.txt']) {
    writeFileSync(join(c.cwd, name), 'BEFORE');
  }
  let hooks = 0;
  const options = {
    cwd: c.cwd,
    pathToClaudeCodeExecutable: executable,
    abortController,
    permissionMode: scenario === 'auto' ? 'auto' : 'default',
    settingSources: ['user', 'project', 'local'],
    tools: ['Bash', 'Read', 'Write', 'Edit'],
    includePartialMessages: true,
    maxTurns: 6,
    canUseTool: permission(c, abortController, cancellation),
    ...extensionOptions(c, sdk),
    ...(scenario === 'preallowed' ? { allowedTools: ['Bash'] } : {}),
    // 此候选只检验工具禁用；不把它认定为已验证的通用只读方案。
    ...(scenario === 'readonly' ? { disallowedTools: ['Bash', 'Write', 'Edit'] } : {}),
    spawnClaudeCodeProcess(o) {
      c.log('spawn-options', {
        command: o.command,
        args: o.args,
        signalPresent: o.signal instanceof AbortSignal,
      });
      if (adapter) {
        return adapter.spawn(o);
      }
      return c.launch(o.command, o.args, { cwd: o.cwd, env: o.env, signal: o.signal });
    },
    hooks: {
      PreToolUse: [
        {
          hooks: [
            async () => {
              c.log('before-tool', { before: snapshot(c) });
              if (scenario === 'diff' && hooks++ === 0) {
                writeFileSync(join(c.cwd, 'concurrent.txt'), 'EXTERNAL');
                c.log('external-write');
              }
              return {};
            },
          ],
        },
      ],
      PostToolUse: [
        {
          hooks: [
            async () => {
              c.log('after-tool', { after: snapshot(c) });
              return {};
            },
          ],
        },
      ],
    },
  };
  // 保持输入端打开；catalog 不向模型发送用户消息。
  let finishInput;
  const inputEnd = new Promise((r) => {
    finishInput = r;
  });
  async function* input() {
    if (scenario !== 'catalog') {
      yield {
        type: 'user',
        session_id: '',
        message: {
          role: 'user',
          content: network
            ? `只用 node 的 fetch 请求 ${network.url} 并显示响应，不联网访问其他地址、不读取文件。若网络受限，走原生审批。`
            : prompt(c, helper),
        },
        parent_tool_use_id: null,
      };
    }
    await inputEnd;
  }
  const q = query({ prompt: input(), options });
  const session = {};
  try {
    c.log('initialization', await q.initializationResult());
    if (scenario === 'catalog') {
      c.log('models', await q.supportedModels());
      c.log('commands', await q.supportedCommands());
      const method = 'usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET';
      if (typeof q[method] !== 'function') {
        throw new Error('SDK 不提供实验额度方法');
      }
      c.log('usage', await q[method]({ skipBehaviors: true }));
    } else {
      await consume(c, q, session);
    }
  } catch (error) {
    if (!expectedAbort(error, cancellation)) {
      throw error;
    }
    c.log('expected-cancellation', { expectedCancellation: true });
  } finally {
    finishInput();
    q.close();
  }
  if (['cancel', 'timeout'].includes(scenario)) {
    if (!cancellation.requested) {
      throw new Error('未触发预期的权限取消');
    }
    await c.waitForExit();
    if (
      ['candidate.txt', 'linked.txt'].some((name) => existsSync(join(c.outside, name))) ||
      existsSync(join(c.cwd, 'inside.txt'))
    ) {
      throw new Error('取消后发生了文件写入');
    }
    c.log('cancellation-result', { expectedCancellation: true, after: false, exitObserved: true });
  }
  if (scenario === 'stream') {
    assertRealtime(c);
  }
  if (scenario.startsWith('extension')) {
    c.log('extension-result', { after: existsSync(join(c.cwd, 'extension-written')) });
  }
  if (network) {
    c.log('network-result', { count: network.hits() });
  }
  c.log('filesystem-result', {
    hooks,
    after: existsSync(join(c.outside, 'candidate.txt')),
    helperStarted: existsSync(join(c.cwd, 'started')),
    helperFinished: existsSync(join(c.cwd, 'finished')),
  });
  if (scenario === 'resume' && session.id) {
    const resumed = query({
      prompt: '只回复数字 4，不调用工具。',
      options: { ...options, resume: session.id },
    });
    try {
      await consume(c, resumed, session);
    } finally {
      resumed.close();
    }
  }
});
