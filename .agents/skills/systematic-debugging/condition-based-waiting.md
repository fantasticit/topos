# Condition-Based Waiting（按条件等待）

> 改编自 obra/superpowers（MIT）。`systematic-debugging` 处理「flaky 测试 / 竞态」时的配套技法。

## 核心

flaky 测试常用「随便 sleep 一段时间」来猜时序，制造竞态：快机器上过、CI 或高负载下挂。**等你真正关心的那个条件，而不是猜它需要多久。**

## 何时用

- 测试里有任意延时（`setTimeout` / `sleep`）
- 测试不稳定（有时过、负载下挂）
- 并行跑时超时
- 在等某个异步操作完成

不要用在：确实在测时序行为（debounce / throttle 间隔）——此时用固定超时，但**必须注释说明为什么**。

## 基本模式

```ts
// ❌ 猜时序
await new Promise((r) => setTimeout(r, 50));
const result = getResult();

// ✅ 等条件
await waitFor(() => getResult() !== undefined);
const result = getResult();
```

常见：等事件 `waitFor(() => events.find(e => e.type === 'DONE'))`、等状态 `waitFor(() => m.state === 'ready')`、等数量 `waitFor(() => items.length >= 5)`、等文件 `waitFor(() => fs.existsSync(p))`。

## 通用轮询实现

```ts
async function waitFor<T>(
  condition: () => T | undefined | null | false,
  description: string,
  timeoutMs = 5000,
): Promise<T> {
  const start = Date.now();
  for (;;) {
    const result = condition();
    if (result) {
      return result;
    }
    if (Date.now() - start > timeoutMs) {
      throw new Error(`等待 ${description} 超时（${timeoutMs}ms）`);
    }
    await new Promise((r) => setTimeout(r, 10)); // 每 10ms 轮询
  }
}
```

## 常见错误

- ❌ 轮询太快（每 1ms）浪费 CPU → ✅ 每 10ms。
- ❌ 没超时，条件永不满足就死循环 → ✅ 必带超时 + 清晰报错。
- ❌ 循环外缓存状态读到旧值 → ✅ 在循环内调用 getter 取新值。

## 固定超时确实正确的少数情况

先等触发条件，再基于**已知时序**（不是猜）等固定时长，并注释原因。例如：先 `waitFor(TOOL_STARTED)`，再等 200ms（= 100ms 间隔 × 2 个 tick，已注明）。
