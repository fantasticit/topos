// Cucumber 通过动态 this 提供每个场景独立的 World。
/* eslint-disable prefer-arrow-callback */
import assert from 'node:assert/strict';
import { After, Given, Then, When } from '@cucumber/cucumber';
import type { ToposHost } from '@topos/host';

import { observeRun, tempRoot, workspaceId } from '../support/host.ts';
import {
  evidence,
  materialInput,
  prepareTeamWorkflow,
  readMemberHistory,
  readWorkflowWork,
  teamWorkflowModel,
  type TemplateName,
} from '../support/member-workflow.ts';

interface World {
  host?: ToposHost;
  model: ReturnType<typeof teamWorkflowModel>;
  failedId: string;
  savedOutput: string;
}

After(async function (this: World) {
  await this.host?.dispose();
});

Given('团队已配置 {string} 流程', async function (this: World, name: TemplateName) {
  this.model = teamWorkflowModel(name);
  this.host = await prepareTeamWorkflow(await tempRoot(), name, this.model.transport);
});

When('用户启动流程且一条并行分支的交付不合格', async function (this: World) {
  assert.ok(this.host);
  await observeRun(this.host, `请按已配置的流程开展核对。${materialInput}`);
});

Then('两条分支实际并行，下游等待，成功交付已保存', async function (this: World) {
  assert.ok(this.host);
  assert.deepEqual(this.model.counts, [1, 1, 0]);
  const tasks = (await readWorkflowWork(this.host)).filter((item) => item.requiresOutput === true);
  assert.deepEqual(
    tasks.map((item) => item.status),
    ['done', 'failed', 'blocked'],
  );
  const [first, failed, downstream] = tasks;
  assert.ok(first?.outputLocator && failed && downstream);
  assert.equal(failed.outputLocator, undefined);
  assert.deepEqual(downstream.dependsOn, [first.id, failed.id]);
  const workspace = await this.host.workspaceOf(workspaceId);
  const persisted = await workspace.process.blobs.get(first.outputLocator);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(persisted)).evidence, [evidence[0]]);
  this.failedId = failed.id;
  this.savedOutput = first.outputLocator;
});

When('用户重开失败的工作项', async function (this: World) {
  assert.ok(this.host);
  this.model.retry(this.failedId);
  await observeRun(this.host, '请只重开本次失败的一项。');
});

Then('只有失败分支补跑，下游收到两份已验收结果', async function (this: World) {
  assert.ok(this.host);
  assert.deepEqual(this.model.counts, [1, 2, 1]);
  const tasks = (await readWorkflowWork(this.host)).filter((item) => item.requiresOutput === true);
  assert.deepEqual(
    tasks.map((item) => item.status),
    ['done', 'done', 'done'],
  );
  assert.equal(tasks[0]?.outputLocator, this.savedOutput);
  assert.equal(tasks[1]?.attempt, 2);
  const history = await readMemberHistory(this.host, this.failedId);
  assert.deepEqual(
    history.map((card) => card.status),
    ['failed', 'done'],
  );
  assert.ok(history[0]?.key);
  assert.equal(history[1]?.key, history[0]?.key);
  assert.ok(
    !history[1]?.blocks?.some((block) => block.kind === 'text' && block.format === 'callout'),
  );
  assert.equal(this.model.handoffs.length, 1);
  for (const reference of evidence) {
    assert.ok(this.model.handoffs[0]?.includes(reference), reference);
  }
});
