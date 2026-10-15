# `@topos/core` interceptors pre-push blocker 诊断

> 诊断日期：2026-10-04。基线为 PR #234 当前工作树。本文只记录根因与最小修复建议，
> 未修改生产代码、测试代码，也未提交或推送。

## 1. 结论

`test/loop/interceptors.test.ts` 的失败不是运行循环吞掉了“盘满了”，也不是 presentation
materialization 把写盘错误错误改写。真正的首个错误是**测试替身在运行时已经不再满足
`SessionLog` 接口**：

```ts
const brittle: SessionLog = {
  ...fixture.log,
  async append(events) {
    /* 注入“盘满了” */
  },
};
```

`199b4c8f`（`refactor(plugin): 收口插件所有权与作用域`）把
`openSessionLog()` 的返回值从一个“方法都是 own enumerable property 的对象字面量”改成了
`DefaultSessionLog` 类实例。类方法位于 `DefaultSessionLog.prototype`，对象展开只复制实例自身的
`options/sessionId/streamId/store`，不会复制 `records/read/lastSeq/appendStaged/completeStaged`。

TypeScript 仍接受这段代码，是对象展开的静态类型把 `SessionLog` 的方法保留了；JavaScript 运行时没有。
因此这是一处测试 double 的运行时形状错误，类型检查抓不到。

`runAgentLoop()` 的第一段主流程先执行：

```text
runAgentLoop
  → recoverUnsettledToolCalls(options.log)
      → log.records()
```

该调用发生在第一次模型 step 和“盘满了”注入之前。于是 `appends === 0` 时就抛出
`TypeError: log.records is not a function`；循环按设计把这个未知异常收敛为
`MODEL_CALL_FAILED`，测试随后看到正确的错误码、错误的消息。

最小正确修复应落在测试替身，不应回退 `SessionLog` 的生产实现，也不应在运行循环里为缺失方法兜底。

## 2. 稳定复现

执行：

```bash
env PATH="/Users/custw/.nvm/versions/node/v24.21.0/bin:/Users/custw/.local/bin:/usr/bin:/bin" \
  pnpm --filter @topos/core exec vitest run test/loop/interceptors.test.ts --reporter=verbose
```

结果稳定为 6 条中 1 条失败：

```text
Expected: "盘满了"
Received: "log.records is not a function"
```

其余 5 条通过，说明 blocker 收敛在“日志写盘失败”这一个测试替身，而非全局 interceptor 或 loop
行为退化。

## 3. 数据流与首个错误点

### 3.1 测试构造出的实际对象

相关位置：

- `packages/topos-core/test/loop/interceptors.test.ts:144`
- `packages/topos-core/src/session/log.ts#DefaultSessionLog`
- `packages/topos-core/src/session/log.ts#openSessionLog`

对当前构建产物直接检查：

```bash
node --input-type=module -e "
  import { openSessionLog } from './packages/topos-core/dist/session/log.js';
  const store = {
    append() {}, read() {}, segments() {}, lastSeq() { return Promise.resolve(0); }
  };
  const log = openSessionLog({ store, sessionId: 'probe' });
  console.log({
    keys: Object.keys(log),
    recordsOwn: Object.hasOwn(log, 'records'),
    recordsType: typeof log.records,
    spreadRecordsType: typeof ({ ...log }).records,
  });
"
```

实测：

```json
{
  "keys": ["options", "sessionId", "streamId", "store"],
  "recordsOwn": false,
  "recordsType": "function",
  "spreadRecordsType": "undefined"
}
```

即：原对象能调用 `records()`，展开后的对象不能。

### 3.2 第一处消费者不是 presentation recovery

相关位置：

- `packages/topos-core/src/loop/run.ts#runAgentLoop`
- `packages/topos-core/src/loop/recovery.ts#recoverUnsettledToolCalls`

`runAgentLoop()` 在进入 `runTurns()` 前先调用 `recoverUnsettledToolCalls(options.log)`；后者第一句为：

```ts
const history = deriveMessages(log.sessionId, await log.records());
```

因此第一处错误在 `recovery.ts`，尚未进入：

- `packages/topos-core/src/loop/step.ts#runStep`；
- `recoverToolPresentationReceipts()`；
- `appendPresentedAssistantMessage()`；
- 测试替身覆盖的 `append()`。

这也解释了为什么得到的错误消息不是“盘满了”：目标故障从未发生。

### 3.3 为什么 presentation/materialization 变更仍是引入背景

`199b4c8f` 为两阶段 presentation materialization 给 `SessionLog` 增加了：

- `appendStaged()`；
- `completeStaged()`；
- publication lease/CAS；
- pending/receipt/completed 校验；
- 多个共享私有方法。

同一提交因此把原来的闭包对象实现改成 `DefaultSessionLog` 类。行为本身没有要求“对象展开必须克隆
全部方法”，但旧测试隐式依赖了这个未声明性质。故障的引入点是**实现形态从对象字面量变成类实例**，
而不是新 `recoverPendingToolPresentations()` 的业务判断。

更直接地说：

- 旧实现：`records` 是 own enumerable property，`{ ...log }` 偶然可用；
- 新实现：`records` 是 prototype method，`{ ...log }` 按 JavaScript 语义必然丢失；
- 既有 `recoverUnsettledToolCalls()` 在变更前就会读 `records()`，所以不需要 presentation recovery 才能
  触发失败。

## 4. 与其他 mock 的比较

仓库中还有四处同类展开：

- `packages/topos-core/test/session/approval-incremental.test.ts` 两处；
- `packages/topos-core/test/session/invariant.test.ts#truncatingAfterFirstRead`；
- `packages/topos-host/test/approval-incremental.test.ts` 一处。

它们目前未必失败，原因不是展开方式正确，而是各自调用面更窄：

- approval reader 只消费被测试显式覆盖的 `read()` 和展开后仍存在的 `sessionId`；
- invariant helper 显式覆盖 `records()`，当前路径不要求其余方法；
- Host approval test 也显式覆盖 `read()/lastSeq()`。

这些是潜在脆弱点，不是本 blocker 的最小修复范围。不要在本次修复中顺手重构全部测试；可以另立
测试辅助函数任务，或至少加一条扫描/评审纪律：**不得用对象展开伪装完整 class-backed port**。

`packages/topos-core/test/security/approval-audit.test.ts` 等用 `as unknown as SessionLog` 的窄替身属于另一种
形状：消费者只要求 `Pick` 式子集，却以完整接口断言。长期应把生产函数参数收窄，但它们没有触发本次
失败。

## 5. 单一根因假设及验证

**假设：**`DefaultSessionLog` 类化后，测试的对象展开丢失原型方法；循环首次调用缺失的
`records()`，抢在故障注入的 `append()` 之前失败。

支持证据：

1. 定向 Vitest 稳定得到 `log.records is not a function`；
2. 运行时检查证明 `records` 在原对象上可调用、不是 own property、展开后为 `undefined`；
3. `runAgentLoop → recoverUnsettledToolCalls → log.records` 是静态可确认的第一条执行路径；
4. blame 显示测试从 `fe7746343` 起未变，类化来自 `199b4c8f`；
5. `199b4c8f^` 的 `openSessionLog()` 返回对象字面量，`records/read/lastSeq` 均是 own property；
6. presentation step 尚未执行，因此新 materialization 判断不是第一因。

该假设已经足够解释全部观察，无需修改生产代码验证第二个变量。

## 6. 最小修复建议

只改 `packages/topos-core/test/loop/interceptors.test.ts` 的 `brittle` 替身，显式转发完整
`SessionLog` 方法，并只覆盖 `append()`：

```ts
const source = fixture.log;
const brittle: SessionLog = {
  sessionId: source.sessionId,
  streamId: source.streamId,
  store: source.store,
  async append(events) {
    appends += 1;
    if (appends > 2) {
      throw new Error('盘满了');
    }
    return source.append(events);
  },
  appendStaged: (...args) => source.appendStaged(...args),
  completeStaged: (...args) => source.completeStaged(...args),
  read: (fromSeq) => source.read(fromSeq),
  records: (options) => source.records(options),
  lastSeq: () => source.lastSeq(),
};
```

要点：

- 用箭头委托给 `source`，不要直接写 `records: source.records`；后者调用时 `this` 会变成替身，继续依赖
  `DefaultSessionLog` 的私有实例布局。
- 不建议只补 `records`。它确实足以越过当前第一个错误，但替身仍谎称实现完整 `SessionLog`，未来走到
  `appendStaged/completeStaged/read/lastSeq` 会再次以同样形态失败。
- 不要把 `DefaultSessionLog` 改回对象字面量。类是两阶段追加内部共享状态的实现选择，`SessionLog`
  契约从未承诺可通过对象展开克隆。
- 不要在 `runAgentLoop` 对 `typeof log.records !== 'function'` 做降级。缺少必需 port 是编程错误，静默跳过
  恢复会破坏“模型可见即已记录”。
- 不要用 `as unknown as SessionLog` 压掉问题；这只会把同一错误推迟到下一次调用。

如果希望以后少写转发字段，可以在 `test/loop/support.ts` 增加一个**显式完整**的
`wrapSessionLog(source, overrides)`，由它逐项绑定/转发接口；不要实现成 `{ ...source, ...overrides }`。
但这不是解除本次 push blocker 的必要条件。

## 7. 修复后的验证命令

### 7.1 最小复验

```bash
env PATH="/Users/custw/.nvm/versions/node/v24.21.0/bin:/Users/custw/.local/bin:/usr/bin:/bin" \
  pnpm --filter @topos/core exec vitest run test/loop/interceptors.test.ts --reporter=verbose
```

期望：6/6 通过；目标用例仍得到 `MODEL_CALL_FAILED`，消息严格为“盘满了”，且
`run.finished` 恰好一条。

### 7.2 相邻接口回归

```bash
env PATH="/Users/custw/.nvm/versions/node/v24.21.0/bin:/Users/custw/.local/bin:/usr/bin:/bin" \
  pnpm --filter @topos/core exec vitest run \
    test/loop/interceptors.test.ts \
    test/loop/presentation-materialization.test.ts \
    test/session/log.test.ts \
    test/session/invariant.test.ts \
    test/session/approval-incremental.test.ts
```

### 7.3 包级门禁

```bash
env PATH="/Users/custw/.nvm/versions/node/v24.21.0/bin:/Users/custw/.local/bin:/usr/bin:/bin" \
  pnpm --filter @topos/core typecheck

env PATH="/Users/custw/.nvm/versions/node/v24.21.0/bin:/Users/custw/.local/bin:/usr/bin:/bin" \
  pnpm --filter @topos/core test
```

最后重新执行仓库 pre-push 原命令，确认没有被下一项门禁接力阻断。

## 8. 变异计划

修复后逐项做单变量变异，并逐字节还原：

1. 删除替身的 `records` 转发。
   - 命令：定向运行 `test/loop/interceptors.test.ts`。
   - 期望：目标用例精确恢复为 `log.records is not a function`；证明测试确实经过运行前恢复路径。
2. 把 `append()` 注入错误改成 `new Error('另一错误')`。
   - 期望：只在消息断言处红；证明原始写盘错误未被吞掉或替换。
3. 把 `if (appends > 2)` 临时改成恒假。
   - 期望：状态断言从预期 `error` 变成实际成功而红；证明用例不是仅靠 mock 形状制造失败。
4. 把 `records` 写成未绑定的 `source.records`，同时禁止展开 `options` 私有字段。
   - 期望：用例红；证明转发必须以 source 为接收者，不依赖类私有布局。

变异 1 是本次回归的直接杀伤证明；变异 2、3 守住原用例“未知写盘异常仍有唯一结构化终态”的原始
行为目标。

## 9. 风险边界

- 当前失败掩盖的是测试 double 错误，不代表 production `SessionLog` 缺少 `records()`。
- 这次只修测试替身，不应顺带改变 presentation publication gate、CAS 或 recovery 顺序。
- `SessionLog` 后续再增加方法时，显式完整替身会在 TypeScript 编译期暴露缺项；对象展开则可能继续
  静默通过。这正是应选择显式转发的原因。
- 其他三份展开式替身值得后续清理，但未证明它们当前造成行为缺陷，不纳入本 blocker 的最小 diff。
