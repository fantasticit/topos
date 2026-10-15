/**
 * **Wire**：资料库插件的两种命名空间帧在终端里只走 CLI 通用渲染（硬切 C3a）。
 *
 * CLI 源码不再认识产物事件：两种帧都带 `display`，正文是一个 `files` 文件块（硬切 C3b），
 * 终端按通用规则打「标题 · 名称 · 大小」。两种帧都不再落成「收到本端不认识的事件」。
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { runCli } from '@cli/cli.js';
import { createInProcessConnector } from '@cli/commands/connect.js';

import { callsToolTurn, fakeModel, makeHome, saysTurn } from '@cli-test/fixtures/agent-home.js';
import type { FakeModel, TempHome } from '@cli-test/fixtures/agent-home.js';
import {
  createOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/cli-official-plugin-runtime.js';

const homes: TempHome[] = [];
let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await createOfficialPluginRuntimeFixture(['artifact']);
});

afterAll(async () => {
  await plugins.revoke();
});

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

async function runOnce(temp: TempHome, model: FakeModel, prompt: string): Promise<string> {
  const lines: string[] = [];
  const io = { out: (line: string) => lines.push(line), err: (line: string) => lines.push(line) };
  await runCli(['run', prompt, '--session', 'sess-artifact-display'], io, {
    env: temp.env(),
    connect: createInProcessConnector({
      modelTransport: model,
      pluginContributions: plugins.registry,
    }),
  });
  return lines.join('\n');
}

describe('CLI 按通用描述符渲染资料库插件的帧', () => {
  it('发布与取代各打一行 owner 写给人看的话，不再是「不认识的事件」', async () => {
    const temp = makeHome();
    homes.push(temp);

    const first = await runOnce(
      temp,
      fakeModel([
        callsToolTurn('c1', 'Write', { path: 'out/report.md', contents: '第一版' }),
        saysTurn('发好了'),
      ]),
      '发布报告',
    );
    const second = await runOnce(
      temp,
      fakeModel([
        callsToolTurn('c2', 'Read', { path: 'out/report.md' }),
        callsToolTurn('c3', 'Write', { path: 'out/report.md', contents: '第二版' }),
        saysTurn('改好了'),
      ]),
      '再发一版',
    );
    const output = `${first}\n${second}`;

    expect(output).not.toContain('收到本端不认识的事件');
    // 发布帧：每次收录一行，带文件名。
    expect(first.split('\n').filter((line) => line.includes('report.md')).length).toBeGreaterThan(
      0,
    );
    // 取代帧：文件块里是取代者那一份，同样以文件名打一行——这一轮发布与取代各一行。
    expect(second.split('\n').filter((line) => /report\.md · \d/u.test(line))).toHaveLength(2);
    // 文件块在终端只按通用渲染出：不印 owner 的内部标识。
    expect(second).not.toMatch(/[0-9a-f]{32}/u);
    // 内部类型码不上屏：命名空间帧的类型串只写给机器。
    expect(output).not.toContain('plugin.p_');
  });
});
