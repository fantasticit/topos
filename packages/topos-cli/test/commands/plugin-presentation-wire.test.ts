import { describe, expect, it } from 'vitest';
import { runCli } from '@/cli';
import { createInProcessConnector } from '@/commands/connect';
import { callsToolTurn, fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';

describe('官方呈现贡献真实CLI接线', () => {
  it('运行与注册表释放后，连接仍持有可消费已接收帧的纯呈现快照', async () => {
    const home = makeHome();
    try {
      const connect = createInProcessConnector({ modelTransport: fakeModel([saysTurn('完成')]) });
      const connection = await connect({
        runId: 'one',
        sessionId: 'one',
        prompt: '完成任务',
        maxTurns: undefined,
        env: home.env(),
      });
      const presentations = connection.eventPresentations;
      expect(presentations?.length).toBeGreaterThan(0);
      await connection.finished;
      expect(connection.eventPresentations).toEqual(presentations);
    } finally {
      await home.cleanup();
    }
  });
  it('真实发布事件经同进程帧进入纯文本，呈现不依赖宿主产物分支', async () => {
    const home = makeHome();
    const output: string[] = [];
    const io = {
      out: (line: string) => output.push(line),
      err: (line: string) => output.push(line),
    };
    try {
      const model = fakeModel([
        callsToolTurn('publish', 'artifact_publish', {
          name: 'wire-report.md',
          contents: '真实发布内容',
        }),
        saysTurn('完成'),
      ]);
      expect(
        await runCli(['run', '生成报告', '--session', 'presentation-wire'], io, {
          env: home.env(),
          connect: createInProcessConnector({ modelTransport: model }),
        }),
      ).toBe(0);
      const published = output.join('\n');
      expect(published).toContain('wire-report.md');
      const command = published.split('\n').find((line) => line.startsWith('topos artifact get '));
      expect(command, published).toBeTypeOf('string');
    } finally {
      await home.cleanup();
    }
  });
});
