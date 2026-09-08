import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { runMeeting } from '@/connectors/tencent-meeting/process.js';

it('分离标准输出并传递进度，使用独立配置目录', async () => {
  const chunks: string[] = [];
  const output = await runMeeting(
    [
      '-e',
      "process.stdout.write(process.env.TMEET_CLI_CONFIG_DIR);process.stderr.write('progress')",
    ],
    {
      binary: process.execPath,
      directory: tmpdir(),
      onOutput: (chunk) => chunks.push(chunk),
    },
  );
  expect(output).toBe(tmpdir());
  expect(chunks.join('')).toContain('progress');
});
it('启动失败与非零退出均拒绝成功结果', async () => {
  await expect(
    runMeeting([], { binary: '/missing-meeting-binary', directory: tmpdir() }),
  ).rejects.toThrow();
  await expect(
    runMeeting(['-e', 'process.exit(2)'], { binary: process.execPath, directory: tmpdir() }),
  ).rejects.toThrow();
});
it('进程运行后取消、超量输出和预先取消均停止执行', async () => {
  const controller = new AbortController();
  await expect(
    runMeeting(['-e', "process.stdout.write('ready');setInterval(()=>{},1000)"], {
      binary: process.execPath,
      directory: tmpdir(),
      signal: controller.signal,
      onOutput: () => controller.abort(),
    }),
  ).rejects.toThrow();
  await expect(
    runMeeting(['-e', "process.stdout.write('x'.repeat(9*1024*1024))"], {
      binary: process.execPath,
      directory: tmpdir(),
    }),
  ).rejects.toThrow();
  expect(() =>
    runMeeting([], { binary: process.execPath, directory: tmpdir(), signal: controller.signal }),
  ).toThrow();
});
