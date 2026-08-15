/**
 * 归一层的测试，重点只有一件事：**终止原因的键不许与上游漂移**。
 *
 * 这份文件是被一条真实运行逼出来的。`TOPOS_STOP` 最初把协议的 `max_turns`
 * 抄成了 `max-turns`、`unknown_stop` 抄成了 `unknown`，于是一次**退出码确实是 3**
 * 的运行被记成了 `unknown`。80 次以 `ok` 收场的运行一次都没能暴露它——
 * 一张只在某条分支上出错的映射表，只有真的走到那条分支才会现形。
 *
 * 所以这里不满足于"举几个例子"：直接把上游的 `RUN_STATUSES` 读出来逐一对表。
 * 上游加一个状态而这边忘了跟，测试就红。
 *
 *   node --test eval/frames.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { factsFromToposFrames, toolClassOf, toposStopOf, TOPOS_STOP_KEYS } from './lib/frames.mjs';
import { EVAL_ROOT } from './lib/workspace.mjs';

/**
 * 上游那份常量表的真身。
 *
 * 用正则从源码里抠，而不是 import：`@topos/core` 是 TypeScript，
 * 而 eval 是一组零依赖的 `.mjs` 脚本，为了读一个数组把构建链拉进来不划算。
 * 抠不到就**判失败**（不是跳过）——静默跳过等于这道机检从未存在。
 */
function upstreamRunStatuses() {
  const source = fs.readFileSync(
    path.resolve(EVAL_ROOT, '../packages/topos-core/src/protocol/events.ts'),
    'utf8',
  );
  const block = /export const RUN_STATUSES = \[([\s\S]*?)\] as const;/u.exec(source);
  assert.notEqual(block, null, '在 protocol/events.ts 里找不到 RUN_STATUSES，本机检已失效');
  return [...block[1].matchAll(/'([a-z_]+)'/gu)].map((match) => match[1]);
}

test('终止原因的键与上游 RUN_STATUSES 逐字一致', () => {
  const upstream = upstreamRunStatuses();
  assert.ok(upstream.length > 0);
  assert.deepEqual([...TOPOS_STOP_KEYS].sort(), [...upstream].sort());
});

test('max_turns 映射成 max-turns——这一条错了，退出码 3 就永远测不出来', () => {
  assert.equal(toposStopOf('max_turns'), 'max-turns');
  assert.equal(toposStopOf('unknown_stop'), 'unknown');
  assert.equal(toposStopOf('ok'), 'ok');
});

test('表外的状态原样留痕，不折成任何看起来正常的值', () => {
  assert.equal(toposStopOf('max-turns'), 'unrecognized:max-turns');
  assert.equal(toposStopOf('whatever'), 'unrecognized:whatever');
});

test('撞上轮数上限的帧流，归一后就是 max-turns', () => {
  const frames = [
    JSON.stringify({
      kind: 'event',
      ts: 1,
      event: { type: 'tool.started', callId: 'c1', name: 'Grep' },
    }),
    JSON.stringify({
      kind: 'event',
      ts: 2,
      event: { type: 'tool.finished', callId: 'c1', name: 'Grep', status: 'ok' },
    }),
    JSON.stringify({
      kind: 'event',
      ts: 3,
      event: { type: 'run.finished', status: 'max_turns', usage: { turns: 1, inputTokens: 127 } },
    }),
  ];
  const facts = factsFromToposFrames(frames);
  assert.equal(facts.stopReason, 'max-turns');
  assert.equal(facts.turns, 1);
  assert.deepEqual(
    facts.toolCalls.map((call) => call.class),
    ['search'],
  );
});

test('没有终态帧时是 no-terminal-state，绝不折成 ok', () => {
  assert.equal(factsFromToposFrames([]).stopReason, 'no-terminal-state');
});

test('工具类别：认不出的名字落 other，不猜', () => {
  assert.equal(toolClassOf('Bash'), 'exec');
  assert.equal(toolClassOf('ask_user'), 'ask');
  assert.equal(toolClassOf('SomeFutureTool'), 'other');
});
