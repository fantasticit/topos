// Cucumber 通过动态 this 提供每个场景独立的 World。
/* eslint-disable prefer-arrow-callback */
import assert from 'node:assert/strict';
import { After, Given, Then, When } from '@cucumber/cucumber';
import type { AgentEnvelope, ToposHost } from '@topos/host';
import {
  model,
  observeRun,
  openHost,
  prepareSession,
  removeRoot,
  sessionId,
  tempRoot,
  workspaceId,
} from '../support/host.ts';

const first = '第一轮的上下文';
const next = '继续处理上一轮';
const missing = 'missing-session';

interface World {
  root?: string;
  host?: ToposHost;
  model: ReturnType<typeof model>;
  run: ReturnType<typeof observeRun>;
}

After(async function (this: World) {
  if (!this.root) {
    return;
  }
  try {
    await this.host?.dispose();
  } finally {
    await removeRoot(this.root);
  }
});

async function launch(world: World, mode: 'reply' | 'wait' | 'fail', reached?: () => void) {
  world.root = await tempRoot();
  world.model = model(mode, reached);
  const host = openHost(world.root, world.model.transport);
  world.host = host;
  await prepareSession(host);
  return host;
}

async function restart(world: World) {
  assert.ok(world.root && world.host);
  await world.host.dispose();
  world.model = model('reply');
  const host = openHost(world.root, world.model.transport);
  world.host = host;
  host.selectWorkspace(workspaceId);
  return host;
}

Given('用户已完成一次对话', async function (this: World) {
  const host = await launch(this, 'reply');
  const { status } = await observeRun(host, first);
  assert.equal(status.reason, undefined);
});

When('用户重启宿主并继续同一会话', async function (this: World) {
  const host = await restart(this);
  assert.ok((await host.listSessions(workspaceId)).some((item) => item.sessionId === sessionId));
  // 不先 attach，保持对直接向冷会话提交这条路径的验证。
  await host.submit(sessionId, next, 'workspace-write');
});

Then('历史会话仍可见，下一次模型请求包含前后两轮输入', async function (this: World) {
  assert.ok(this.host);
  const frames: AgentEnvelope[] = [];
  await this.host.replayHistory((frame) => frames.push(frame), sessionId);
  assert.ok(JSON.stringify(frames).includes(first));
  // 宿主 submit 只完成派发，等待实际模型调用，避免靠执行机速度断言。
  const { setTimeout } = await import('node:timers/promises');
  const deadline = Date.now() + 3000;
  while (!this.model.requests.length && Date.now() < deadline) {
    await setTimeout(10);
  }
  assert.equal(this.model.requests.length, 1);
  const request = JSON.stringify(this.model.requests[0]);
  assert.ok(request.includes(first));
  assert.ok(request.includes(next));
});

When('用户重启宿主并向不存在的会话发送消息', async function (this: World) {
  const host = await restart(this);
  await assert.rejects(host.submit(missing, next, 'workspace-write'), /不存在/);
});

Then('宿主拒绝该输入，且既不建会话也不请求模型', async function (this: World) {
  assert.ok(this.host);
  assert.equal(this.model.requests.length, 0);
  assert.ok(
    !(await this.host.listSessions(workspaceId)).some((item) => item.sessionId === missing),
  );
});

Given('模型正在等待客户端停止', async function (this: World) {
  const { promise, resolve } = Promise.withResolvers<void>();
  const host = await launch(this, 'wait', resolve);
  this.run = observeRun(host, '发起一次运行');
  await Promise.race([
    promise,
    this.run.then(() => {
      assert.fail('运行应等待用户停止');
    }),
  ]);
});

When('用户停止运行', function (this: World) {
  assert.ok(this.host);
  this.host.interruptSession(sessionId);
});

Then('客户端收到用户停止的终态', async function (this: World) {
  assert.equal((await this.run).status.stopped, true);
});

When('模型执行失败', async function (this: World) {
  this.run = observeRun(await launch(this, 'fail'), '这次输入将失败');
  await this.run;
});

Then('客户端及重连的客户端都收到同一用户输入的失败终态', async function (this: World) {
  assert.ok(this.host);
  const { status, userFrameId } = await this.run;
  assert.ok(status.reason && userFrameId);
  assert.equal(status.failedUserFrameId, userFrameId);
  assert.notEqual(status.stopped, true);
  const frames: AgentEnvelope[] = [];
  await this.host.attach((frame) => frames.push(frame), sessionId);
  assert.ok(
    frames.some(
      (frame) =>
        frame.type === 'status' &&
        frame.phase === 'idle' &&
        frame.reason === status.reason &&
        frame.failedUserFrameId === userFrameId,
    ),
  );
});

When('模型正常完成', async function (this: World) {
  this.run = observeRun(await launch(this, 'reply'), '发起一次正常运行');
  await this.run;
});

Then('客户端收到无停止或失败标记的终态', async function (this: World) {
  const { status } = await this.run;
  assert.equal(status.reason, undefined);
  assert.notEqual(status.stopped, true);
  assert.equal(status.failedUserFrameId, undefined);
});
