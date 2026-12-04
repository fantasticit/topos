/* eslint-disable prefer-arrow-callback */
import assert from 'node:assert/strict';
import { After, Given, When, Then } from '@cucumber/cucumber';
import { capabilityFixture, type CapabilityFixture } from '../support/companion-capabilities.ts';
import { tempRoot } from '../support/host.ts';
interface World {
  capabilities?: CapabilityFixture;
}
const COMMAND_TOOL = process.platform === 'win32' ? 'PowerShell' : 'Bash';

After(async function (this: World) {
  await this.capabilities?.host.dispose();
});
Given('两位伙伴和普通对话均可使用执行命令', { timeout: 15_000 }, async function (this: World) {
  this.capabilities = await capabilityFixture(await tempRoot());
  const f = this.capabilities;
  for (const id of [f.a.canonicalSessionId, f.b.canonicalSessionId, f.ordinary]) {
    assert.ok((await f.run(id)).includes(COMMAND_TOOL));
  }
});
When('用户通过能力配置关闭第一位伙伴的执行命令', async function (this: World) {
  const f = this.capabilities!;
  const tools = (await f.call('companions.tools')) as {
    id: string;
    available: boolean;
    toolNames: string[];
  }[];
  f.a = (await f.call('companions.update', {
    id: f.a.id,
    name: f.a.name,
    expectedRevision: f.a.revision,
    requestId: 'disable',
    tools: tools
      .filter((tool) => tool.available && tool.id !== COMMAND_TOOL)
      .flatMap((tool) => tool.toolNames),
  })) as typeof f.a;
});
Then('第一位伙伴运行不含命令工具而其他对话仍可用', async function (this: World) {
  const f = this.capabilities!;
  assert.ok(!(await f.run(f.a.canonicalSessionId)).includes(COMMAND_TOOL));
  assert.ok((await f.run(f.b.canonicalSessionId)).includes(COMMAND_TOOL));
  assert.ok((await f.run(f.ordinary)).includes(COMMAND_TOOL));
});
When('用户恢复第一位伙伴跟随全局', async function (this: World) {
  const f = this.capabilities!;
  await f.call('companions.update', {
    id: f.a.id,
    name: f.a.name,
    expectedRevision: f.a.revision,
    requestId: 'restore',
    tools: null,
  });
});
Then('第一位伙伴运行重新包含命令工具', async function (this: World) {
  const f = this.capabilities!;
  assert.ok((await f.run(f.a.canonicalSessionId)).includes(COMMAND_TOOL));
});
