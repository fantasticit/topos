/**
 * 把两个 harness 各自的输出**归一成同一组事实**。
 *
 * 归一是对照实验的前提：两条引擎的原始输出形状完全不同（一边是协议帧，一边是
 * SDK 消息流），若各算各的指标，最后那张对照表比较的就不是同一件事。
 *
 * 归一后的形状（`RunFacts`）：
 *
 * | 字段 | 含义 |
 * |---|---|
 * | `stopReason` | `ok` / `max-turns` / `error` / `interrupted` / `unknown` / `no-terminal-state` |
 * | `turns` | 轮数 |
 * | `inputTokens` / `outputTokens` / `cacheReadTokens` / `cacheWriteTokens` | 用量 |
 * | `thinkingChars` | **本实验的自变量**：推理内容的字符数，两条引擎都拿得到 |
 * | `thinkingMs` | 推理耗时；只有逐增量带时间戳的那条引擎给得出，另一条是 `null` |
 * | `toolCalls` | `{ name, class, status, durationMs }`，`class` 已跨引擎归一 |
 *
 * `no-terminal-state` 单列，**绝不折成 `ok`**：链路先断而终态没来，我们不知道它成没成，
 * 而"不知道"与"成了"在评测数据里差着一个结论。
 */

/**
 * 工具名 → 归一类别。
 *
 * 按**名字**归一而不是按各自的 `kind` 字段：两个 harness 的工具名恰好一致
 * （Read / Write / Edit / Bash / Glob / Grep），而 `kind` 只有一边有。
 * 认不出的名字落 `other`，**不猜**——猜错会让「命令真的执行了」这条 check 判反。
 */
const TOOL_CLASSES = {
  Read: 'read',
  Write: 'write',
  Edit: 'write',
  MultiEdit: 'write',
  NotebookEdit: 'write',
  Bash: 'exec',
  BashOutput: 'exec',
  Glob: 'search',
  Grep: 'search',
  Skill: 'skill',
  TodoWrite: 'other',
  // Topos 内置的提问工具（`@topos/core` 的 `ASK_TOOL_NAME`）。**必须单列**：
  // 「模型问了但没人可答」与「模型压根没问」是两种完全不同的行为，
  // 而把它折进 `other`，报告上就再也分不出这两者。
  ask_user: 'ask',
};

export function toolClassOf(name) {
  return TOOL_CLASSES[name] ?? 'other';
}

const EMPTY_FACTS = {
  stopReason: 'no-terminal-state',
  turns: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  thinkingChars: 0,
  thinkingMs: null,
  toolCalls: [],
  answer: '',
};

/**
 * `run.finished.status` → 归一后的终止原因。
 *
 * **键必须与 `@topos/core` 的 `RUN_STATUSES` 逐字相同**（`protocol/events.ts`）：
 * 那边是 `max_turns` / `unknown_stop`（下划线），不是 `max-turns` / `unknown`。
 * 这张表最初就把这两个键抄错了，而 80 次全部以 `ok` 收场的运行**一次都没能暴露它**
 * ——第一条刻意撞轮数上限的用例跑起来才现形：CLI 明明返回了退出码 3，
 * 这里却把它记成了 `unknown`。`frames.test.mjs` 现在拿上游的常量表机检这件事。
 */
const TOPOS_STOP = {
  ok: 'ok',
  error: 'error',
  interrupted: 'interrupted',
  max_turns: 'max-turns',
  truncated: 'truncated',
  unknown_stop: 'unknown',
};

/**
 * 表里没有的状态**原样留痕**。
 *
 * 从前这里是 `?? 'unknown'`，与上一行注释里"不折成任何已知值"的自述正好相反：
 * 一个抄错的键会安静地变成一个看起来很正常的终止原因，报告上完全看不出来。
 * 留成 `unrecognized:<原值>` 之后，同样的漂移下次会**吵**。
 */
export function toposStopOf(status) {
  return TOPOS_STOP[status] ?? `unrecognized:${status}`;
}

/** 供测试拿去与上游 `RUN_STATUSES` 逐一对表。 */
export const TOPOS_STOP_KEYS = Object.keys(TOPOS_STOP);

/**
 * 消费 `topos run --json` 的逐行协议帧。
 *
 * `thinkingMs` 的口径：**同一条推理消息内，首个增量到末个增量的时间跨度之和**。
 * 它系统性地少算了「请求发出到首个推理 token 到达」那一段（那段里既有排队也有
 * 推理），因此**只可用于组间对比，不可当作绝对推理耗时**。如实写在这里，
 * 免得报告里的数字被当成后者。
 */
export function factsFromToposFrames(lines) {
  const facts = { ...EMPTY_FACTS, toolCalls: [] };
  const started = new Map();
  const reasoning = new Map();
  let answer = '';
  for (const line of lines) {
    const event = parseFrame(line);
    if (event === undefined) {
      continue;
    }
    ingestToposEvent(event, { facts, started, reasoning, appendAnswer: (t) => (answer += t) });
  }
  facts.thinkingMs = [...reasoning.values()].reduce(
    (sum, span) => sum + (span.last - span.first),
    0,
  );
  facts.answer = answer;
  return facts;
}

function parseFrame(line) {
  const text = line.trim();
  if (text === '' || !text.startsWith('{')) {
    return undefined;
  }
  try {
    const frame = JSON.parse(text);
    return frame.kind === 'event' ? { ...frame.event, ts: frame.ts } : undefined;
  } catch {
    return undefined;
  }
}

function ingestToposEvent(event, ctx) {
  const { facts, started, reasoning } = ctx;
  switch (event.type) {
    case 'message.delta':
      if (event.channel === 'reasoning') {
        facts.thinkingChars += event.text.length;
        const span = reasoning.get(event.messageId) ?? { first: event.ts, last: event.ts };
        reasoning.set(event.messageId, { first: span.first, last: event.ts });
      } else {
        ctx.appendAnswer(event.text);
      }
      break;
    case 'tool.started':
      started.set(event.callId, event.name);
      break;
    case 'tool.finished':
      facts.toolCalls.push({
        name: event.name ?? started.get(event.callId) ?? '?',
        class: toolClassOf(event.name ?? started.get(event.callId) ?? '?'),
        status: event.status,
        durationMs: event.durationMs ?? null,
      });
      break;
    case 'run.finished':
      facts.stopReason = toposStopOf(event.status);
      Object.assign(facts, {
        turns: event.usage?.turns ?? 0,
        inputTokens: event.usage?.inputTokens ?? 0,
        outputTokens: event.usage?.outputTokens ?? 0,
        cacheReadTokens: event.usage?.cacheReadTokens ?? 0,
        cacheWriteTokens: event.usage?.cacheWriteTokens ?? 0,
      });
      break;
    default:
      break;
  }
}

/**
 * Claude Agent SDK 的消息流 → 同一组事实。
 *
 * SDK 的终止原因分两层：`is_error` 与 `subtype`。**`error_max_turns` 必须映射到
 * `max-turns`**，否则这条引擎上的伪成功会被算成失败或成功中的某一种，
 * 而两者都不是它真实的样子。
 */
export function factsFromClaudeMessages(messages) {
  const facts = { ...EMPTY_FACTS, toolCalls: [], thinkingMs: null };
  let answer = '';
  for (const message of messages) {
    if (message.type === 'assistant') {
      for (const block of message.message?.content ?? []) {
        if (block.type === 'thinking') {
          facts.thinkingChars += (block.thinking ?? '').length;
        } else if (block.type === 'text') {
          answer += block.text ?? '';
        } else if (block.type === 'tool_use') {
          facts.toolCalls.push({
            name: block.name,
            class: toolClassOf(block.name),
            status: 'ok',
            durationMs: null,
          });
        }
      }
    }
    if (message.type === 'result') {
      facts.stopReason = claudeStopOf(message);
      Object.assign(facts, {
        turns: message.num_turns ?? 0,
        inputTokens: message.usage?.input_tokens ?? 0,
        outputTokens: message.usage?.output_tokens ?? 0,
        cacheReadTokens: message.usage?.cache_read_input_tokens ?? 0,
        cacheWriteTokens: message.usage?.cache_creation_input_tokens ?? 0,
      });
    }
  }
  facts.answer = answer;
  return facts;
}

function claudeStopOf(result) {
  if (result.subtype === 'error_max_turns') {
    return 'max-turns';
  }
  if (result.subtype === 'error_during_execution') {
    return 'error';
  }
  return result.is_error === true ? 'error' : 'ok';
}

/**
 * 工具**调用**的结局与工具**执行**的结局是两回事。
 *
 * Claude SDK 的消息流里，`tool_use` 块只说"模型要调它"，成没成在后一条 `user`
 * 消息的 `tool_result` 里。这里把结果回填到对应的调用上——不回填的话，
 * 一次全数失败的运行在 `toolUsed` 这条 check 上照样是绿的。
 */
export function backfillClaudeToolResults(messages, facts) {
  const errors = new Set();
  for (const message of messages) {
    if (message.type !== 'user') {
      continue;
    }
    for (const block of message.message?.content ?? []) {
      if (block.type === 'tool_result' && block.is_error === true) {
        errors.add(block.tool_use_id);
      }
    }
  }
  let index = 0;
  for (const message of messages) {
    if (message.type !== 'assistant') {
      continue;
    }
    for (const block of message.message?.content ?? []) {
      if (block.type === 'tool_use') {
        facts.toolCalls[index].status = errors.has(block.id) ? 'error' : 'ok';
        index += 1;
      }
    }
  }
  return facts;
}
