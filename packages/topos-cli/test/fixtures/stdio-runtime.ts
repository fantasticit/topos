/**
 * 被 spawn 出来的**运行时侧**假进程（tasks 2.3 / 2.5）。
 *
 * 它不是玩具：它走的是 `createStdioServerTransport`——将来真正的 `topos serve`
 * 用的同一份实现。测试因此覆盖的是生产路径，而不是一条只为测试存在的旁路。
 *
 * 两条口径在这里体现得最直白：
 *
 *  - **标准输出只走帧。** 这个文件里没有一处 `console.log`；诊断全部走标准错误。
 *    往 stdout 写一行人话，就是往帧流里插一行解不开的东西。
 *  - **剧本与父进程共用一份**（`../transport/frame-scripts.ts`），
 *    否则"两条传输的帧结构一致"就成了两份代码碰巧长得像。
 */
import { createStdioServerTransport } from '../../src/transport/stdio.js';
import { framesOf, isScriptName } from '../transport/frame-scripts.js';

const script = process.argv[2];
if (!isScriptName(script)) {
  process.stderr.write(`未知剧本：${String(script)}\n`);
  process.exit(2);
}

const server = createStdioServerTransport();

server.onDecodeFailure((failure) => {
  process.stderr.write(`解码失败 ${failure.error.code}: ${failure.line}\n`);
});

/**
 * 收到客户端帧就回一条通知。
 *
 * 这是**往返**的那一半：只验证子进程能收到帧还不够，必须证明它解出来的东西
 * 与客户端发出去的是同一件事——所以把解出来的内容原样回送。
 */
server.onClientFrame((frame) => {
  if (frame.kind === 'reply') {
    server.send({
      v: frame.v,
      runId: frame.runId,
      seq: 900 + frame.seq,
      ts: frame.ts,
      kind: 'event',
      event: {
        type: 'notice',
        level: 'info',
        message: `已收到应答 ${frame.id}`,
        code: frame.payload.type,
      },
    });
    return;
  }
  if (frame.kind === 'interrupt') {
    server.send({
      v: frame.v,
      runId: frame.runId,
      seq: 999,
      ts: frame.ts,
      kind: 'event',
      event: {
        type: 'run.finished',
        status: 'interrupted',
        usage: {
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          turns: 0,
          wallMs: 0,
        },
        ...(frame.reason === undefined
          ? {}
          : { error: { code: 'interrupted', message: frame.reason } }),
      },
    });
  }
});

server.onClose(() => {
  // 父进程合上管道 = 收摊。不强杀自己，让退出码保持 0（正常结束）。
  process.exitCode = 0;
});

for (const frame of framesOf(script)) {
  server.send(frame);
}
