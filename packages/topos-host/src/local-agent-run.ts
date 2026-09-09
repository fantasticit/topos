/**
 * 本机命令行 Agent（Claude Code / Codex）那条路上的**读输出**这一半。
 *
 * ## 为什么单独一个模块
 *
 * 它有两个完全不同的读者：一个是**用户**（此刻在做什么、为什么没成），一个是
 * **调用方**（最终回复是什么）。两者的判据不一样、失败方向也不一样，而它们此前挤在
 * `agent-delegate.ts` 里两个三行函数里，谁都测不到——那两个函数只在真的起一个进程
 * 之后才走得到。
 *
 * ## 形状不是猜的
 *
 * `claude -p --output-format stream-json --verbose` 与 `codex exec --json` 的行形状
 * 是在本机真跑一次录下来的。**它们彼此不同，且往后每接一个 CLI 就多一种**——所以
 * 这里只做一件事：把各家的行翻成**一句人话**，协议那一侧（`member.progress`）不认识
 * 任何一家的形状。
 *
 * ## 一句进度里不许有命令原文
 *
 * 它是发给界面直接摆出来的（`MemberProgressEvent.note` 上写着这条）。命令行里可能有
 * 令牌、路径、整段脚本；`description` 是 CLI 自己写的一句人话，有就用它，没有就只报
 * 工具名——**宁可少说，不许把原文摆上屏**。
 */
import type { ProcessRunResult } from '@topos/core';

/**
 * 一句进度的长度上限。它是卡片上的一行，不是日志：更长的部分对"它在干什么"
 * 这个问题一个字都不多答，只会把那张卡撑开。
 */
const NOTE_LIMIT = 120;

/** 跑砸那句话里带多少原文。够认出"未登录""配额用完"这类，又不至于糊满一屏。 */
const TAIL_LIMIT = 400;

function clip(text: string, limit: number): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > limit ? `${one.slice(0, limit)}…` : one;
}

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/**
 * 一个**按行**读 JSONL 的读者。
 *
 * `push` 收到的是端口交下来的**任意分片**——一行被切成两半是常态，不是异常
 * （`ProcessRunRequest.onOutput` 明说"实现按读到的分片如实回调，合并由调用方决定"）。
 * 因此这里自己攒半行，只有真的读到换行才算一行。
 */
export interface LocalStreamReader {
  /** 喂一段输出；每认出一句进度就回调一次。 */
  push(chunk: string, onNote: (note: string) => void): void;
  /**
   * 进程收场了，**把攒着的那半行交出去**。
   *
   * 最后一行不带换行是常态而不是异常。没有这一口的话，攒半行的读者永远等不到那个
   * 换行，`result` 那一行进不了解析器，一次**成功**的运行会被判成「没有交回结论」
   * ——而那句话会连同它的全部输出摆到用户面前。
   *
   * 幂等：调第二次不会把同一行再解析一遍。
   */
  end(): void;
  /** 最终回复。没读到就是 `undefined`——**不编一个**，那正是要报出去的失败。 */
  result(): string | undefined;
}

interface LineReader {
  push(chunk: string): void;
  /** 收场：把剩下的半行当作完整的一行交出去。再调不会重复。 */
  end(): void;
}

function lineReader(onLine: (line: string) => void): LineReader {
  let pending = '';
  return {
    push(chunk: string): void {
      pending += chunk;
      for (;;) {
        const at = pending.indexOf('\n');
        if (at < 0) {
          return;
        }
        const line = pending.slice(0, at).trim();
        pending = pending.slice(at + 1);
        if (line !== '') {
          onLine(line);
        }
      }
    },
    end(): void {
      const line = pending.trim();
      // 先清空再交出去：交的过程中若再被调一次，攒着的东西已经不在了。
      pending = '';
      if (line !== '') {
        onLine(line);
      }
    },
  };
}

/** Claude Code 的 `assistant` 帧里那一段内容 → 一句进度。 */
function claudeNoteOf(part: Record<string, unknown>): string | undefined {
  if (part.type === 'text') {
    const text = textOf(part.text);
    return text === undefined ? undefined : clip(text, NOTE_LIMIT);
  }
  if (part.type !== 'tool_use') {
    return undefined;
  }
  const name = textOf(part.name) ?? '工具';
  // `description` 是 CLI 自己写的一句人话；没有它就只报工具名，**不摆命令原文**。
  const described = textOf(recordOf(part.input).description);
  return described === undefined ? `正在执行 ${name}` : clip(described, NOTE_LIMIT);
}

export function claudeStreamReader(): LocalStreamReader {
  let result: string | undefined;
  let onNote: (note: string) => void = () => undefined;
  const read = lineReader((line) => {
    let event: Record<string, unknown>;
    try {
      event = recordOf(JSON.parse(line));
    } catch {
      // 不是 JSON 的一行照旧丢掉：CLI 偶尔会往 stdout 写别的东西，而那不该让整次运行失败。
      return;
    }
    if (event.type === 'result') {
      // **`is_error` 为真时不算结论**：那一行的 `result` 可能是一段错误描述，
      // 把它当成成员的产出交回去，是拿一次失败冒充一份交付。
      result = event.is_error === true ? undefined : textOf(event.result);
      return;
    }
    if (event.type !== 'assistant') {
      return;
    }
    const content = recordOf(event.message).content;
    for (const part of Array.isArray(content) ? content : []) {
      const note = claudeNoteOf(recordOf(part));
      if (note !== undefined && note !== '') {
        onNote(note);
      }
    }
  });
  return {
    push(chunk, notify): void {
      onNote = notify;
      read.push(chunk);
    },
    end: () => read.end(),
    result: () => result,
  };
}

/** Codex 的条目类型 → 一句人话。认不出的条目不出声，宁可少报一句。 */
const CODEX_ITEM_NOTES: Readonly<Record<string, string>> = {
  command_execution: '正在执行命令',
  file_change: '正在改动文件',
  mcp_tool_call: '正在调用外部工具',
  web_search: '正在检索资料',
  reasoning: '正在分析',
};

export function codexStreamReader(): LocalStreamReader {
  let result: string | undefined;
  let onNote: (note: string) => void = () => undefined;
  const read = lineReader((line) => {
    let event: Record<string, unknown>;
    try {
      event = recordOf(JSON.parse(line));
    } catch {
      return;
    }
    if (event.type !== 'item.completed') {
      return;
    }
    const item = recordOf(event.item);
    if (item.type === 'agent_message') {
      // **最后一条作数**：一次运行里可能有多段回复，成员交回去的是收场那一段。
      result = textOf(item.text) ?? result;
      return;
    }
    const note = typeof item.type === 'string' ? CODEX_ITEM_NOTES[item.type] : undefined;
    if (note !== undefined) {
      onNote(note);
    }
  });
  return {
    push(chunk, notify): void {
      onNote = notify;
      read.push(chunk);
    },
    end: () => read.end(),
    result: () => result,
  };
}

/**
 * 一次本机 Agent 没跑成，**对用户说什么**。
 *
 * 四种处境各说各的，一句都不许合并——它们的下一步完全不同：
 *
 *  - **起不来**：命令路径错了或没有执行权限，要去 Agent 配置里改。
 *  - **超时**：活太大或卡住了，要拆小或重派。
 *  - **跑完了没结论**：最常见的是**没登录 / 配额用完**，而那两样 `claude -p` 都以
 *    0 退出码收场。此前这里说的是「已退出，但没有返回最终回复」——读到它的人会以为
 *    模型不肯说话，而真正该做的是去那个 CLI 里登录。**把它自己说的话原样带出来**：
 *    原因是开集，没有一句通用的话概括得了，而那段原文正是用户去搜索、去修的依据。
 *  - **什么都没说**：如实说退出码，不编一个原因。
 */
export function localFailureMessage(label: string, result: ProcessRunResult): string {
  if (result.spawnError !== undefined) {
    return `${label} 没能启动：${clip(result.spawnError, TAIL_LIMIT)}。请在「智能体」里确认它的命令路径仍然有效。`;
  }
  if (result.timedOut) {
    return `${label} 超时未收场，进程已被终止。请把这项工作拆小后重新指派。`;
  }
  const said = clip(`${result.stderr}\n${result.stdout}`, TAIL_LIMIT);
  if (said === '') {
    return `${label} 已退出（退出码 ${String(result.exitCode)}），没有任何输出。请确认它在本机可以正常启动并已完成登录。`;
  }
  return (
    `${label} 没有交回结论（退出码 ${String(result.exitCode)}）。它自己说的是：${said}` +
    ' 请按这句话处理后重新指派；若提示未登录或额度不足，需要先在该命令行工具里完成登录。'
  );
}
