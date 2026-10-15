/**
 * CLI 通用扩展帧渲染的生产 Wire（G2 / U6）。
 *
 * 现网 Memory 在每轮开场发一条带呈现描述的扩展帧（`extensionDisplayEvent`）。CLI 从前
 * 不认通用描述，把它打成「收到本端不认识的事件」；改为只按通用描述符渲染之后，终端里
 * 是 owner 写给人看的那一行。CLI 源码里没有 Memory 的任何字节——门禁由
 * `platform-plugin-ownership` 与本包其余 owner 门禁守着。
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
  plugins = await createOfficialPluginRuntimeFixture(['memory']);
});

afterAll(async () => {
  await plugins.revoke();
});

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

async function runOnce(
  temp: TempHome,
  model: FakeModel,
  prompt: string,
  sessionId: string,
): Promise<string> {
  const lines: string[] = [];
  const io = { out: (line: string) => lines.push(line), err: (line: string) => lines.push(line) };
  await runCli(['run', prompt, '--session', sessionId], io, {
    env: temp.env(),
    connect: createInProcessConnector({
      modelTransport: model,
      pluginContributions: plugins.registry,
    }),
  });
  return lines.join('\n');
}

describe('CLI 按通用描述符渲染扩展帧', () => {
  it('带描述的现网扩展帧打成 owner 写给人看的一行，不再是「不认识的事件」', async () => {
    const temp = makeHome();
    homes.push(temp);
    await runOnce(
      temp,
      fakeModel([
        callsToolTurn('c1', 'memory_write', { text: '用户的名字是小明' }),
        saysTurn('记住了'),
      ]),
      '记住我的名字',
      'sess-display-a',
    );

    const output = await runOnce(
      temp,
      fakeModel([saysTurn('你叫小明')]),
      '我的名字',
      'sess-display-b',
    );

    expect(output).not.toContain('收到本端不认识的事件');
    const line = output.split('\n').find((one) => one.includes('本轮参考了 1 条记忆'));
    expect(line).toBeDefined();
    // 内部类型码不上屏：那是写给机器的标识。
    expect(line).not.toContain('memory');
  });
});
