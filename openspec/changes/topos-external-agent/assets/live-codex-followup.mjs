const print = (value) => process.stdout.write(`${value}\n`);
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
const stateFile = process.argv[2];
if (!stateFile || !path.isAbsolute(stateFile)) {
  throw new Error('需要指定前一阶段生成的绝对状态文件路径。');
}
const state = JSON.parse(await readFile(stateFile, 'utf8'));
const { openExternalSession } =
  await import('../../../../packages/topos-cli/dist/commands/external-session.js');
const { createNodeProcessSupervisor } =
  await import('../../../../packages/topos-plugin-external-agent/dist/node/index.js');
const { externalAgentCommand } =
  await import('../../../../packages/topos-cli/dist/commands/external-agent.js');
const env = { ...process.env, TOPOS_HOME: state.home };
const native = createNodeProcessSupervisor();
let connection;
let interrupted = false;
const supervisor = {
  dispose: () => native.dispose(),
  launch: (options) =>
    native.launch({
      ...options,
      stdout(bytes) {
        options.stdout(bytes);
        if (!interrupted && bytes.toString().includes('"method":"turn/started"')) {
          interrupted = true;
          connection.client.send({
            v: 1,
            seq: 1,
            ts: Date.now(),
            runId: 'cancel-live',
            kind: 'interrupt',
          });
        }
      },
    }),
};
const lines = [];
const session = await openExternalSession({
  env,
  sessionId: state.sessionId,
  authorizeTask: true,
  showAuthorization: (text) => lines.push(text),
  supervisor,
});
try {
  connection = await session.beginTurn({
    runId: 'cancel-live',
    prompt: '检查 proof.txt 的内容。等待后续指令，不修改任何文件。',
    maxTurns: undefined,
  });
  connection.client.onServerFrame((frame) => lines.push(JSON.stringify(frame)));
  const cancelled = await connection.finished;
  if (!interrupted || cancelled.status !== 'interrupted') {
    throw new Error('真实取消未生效');
  }
  print(
    JSON.stringify({
      stage: 'cancelled',
      status: cancelled.status,
      providerSessionId: state.providerSessionId,
    }),
  );
  await connection.client.close();
  connection = await session.beginTurn({
    runId: 'resume-live',
    prompt: '继续同一任务，把 proof.txt 精确改为 gamma。不要提交，简短报告。',
    maxTurns: undefined,
  });
  connection.client.onServerFrame((frame) => lines.push(JSON.stringify(frame)));
  const resumed = await connection.finished;
  if (resumed.status !== 'ok') {
    throw new Error('真实取消后恢复失败');
  }
  print(JSON.stringify({ stage: 'resumed', status: resumed.status }));
  await connection.client.close();
} finally {
  await writeFile(`${state.temp}/cancel-resume.jsonl`, lines.join('\n'));
  await session.close();
}
const output = [];
const deps = {
  env,
  io: {
    out: (text) => output.push(text),
    err: (text) => {
      throw new Error(text);
    },
  },
};
const common = { kind: 'external-agent', id: state.taskId, sessionId: state.sessionId };
await externalAgentCommand({ ...common, action: 'diff' }, deps);
const preview = JSON.parse(output.join(''));
await writeFile(`${state.temp}/review.json`, JSON.stringify(preview, null, 2));
if (!preview.files.some((file) => file.path === 'proof.txt') || !preview.patch.includes('gamma')) {
  throw new Error('差异未包含最终产物');
}
print(JSON.stringify({ stage: 'review', fingerprint: preview.fingerprint, files: preview.files }));
// 此脚本仅供人工核对后显式执行合入；不在验收第一阶段自动合入。
print(`审阅文件：${state.temp}/review.json`);
