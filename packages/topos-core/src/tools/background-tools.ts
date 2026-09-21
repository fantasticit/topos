/**
 * 长驻进程的两个配套工具：`BackgroundOutput`（读增量 / 列清单）与 `BackgroundKill`（收走）。
 *
 * ## 为什么是两个而不是三个
 *
 * 第三个本该是"列出来"。每一条工具描述**每次请求都进上下文**，而"现在有哪些"与
 * "那一条怎么样了"本来就是同一个问题的两种粒度——因此 `BackgroundOutput` 的 `id`
 * 是可选的，不给就是那张清单。这与本仓给 PowerShell 单独写一份描述时算的是同一笔账
 * （`tools/bash.ts` 里那段"代价要说清"）。
 *
 * ## 名字为什么不随方言变
 *
 * `Bash` / `PowerShell` 那对名字必须跟着实际讲的语言走（`topos-windows-runnable` D-W1），
 * 理由是**模型会照着名字写语法**。这两个工具一个字的 shell 语言都不解释——它们收的是
 * 一个进程 id。跟着方言改名只会让白名单、专家配置、界面标签各多一组分支，换不来任何
 * 一处更正确的行为。
 *
 * ## 正文同时走进度通道
 *
 * **这两个工具的返回正文还要原样发一份到 `context.progress`**（协议 `tool.progress`）。
 * 理由是结构性的，不是为了好看：`tool.finished` 按定义不带输出（`protocol/events.ts`
 * 那份注释逐字写着"结果落在会话日志的 `tool.result` 里，不上帧流"），于是**工具结果
 * 上屏的唯一载体就是 `tool.progress`**——而在此之前全仓只有前台命令工具在发它。
 * 后果是用户展开界面上那张「查看后台进程」的卡片，看到的只有入参 `{"id":"bg_2"}`，
 * 而"这条进程在跑什么命令"就写在返回正文的第一行里。
 *
 * **发出去的是同一个字符串，不是第二份**（见 {@link deliver}）：本仓骨架约束里那条
 * 「模型可见即已记录、投影不得凭空拼接」要求的正是这个——界面画的那行命令必须就是
 * 模型读到的那行，而不是界面按自己的理解拼出来的。
 *
 * **失败那一档不发**：失败原因走 `tool.finished` 的 `error`，界面已经有一处摆它
 * （`ProcessCard` 的 `FailureReason`）；再发一遍等于同一句话在同一张卡上出现两次。
 *
 * ## 输出不在这里截断
 *
 * 与所有工具同规矩：**一律返回全文**，超阈时改写成预览是 `tools.post-execute` 上那条
 * 溢出策略的事（`@topos/plugin-context` 的 `spill-policy.ts`）。于是长驻进程那段可能
 * 很长的日志，与命令输出走的是**同一条**溢出路径与同一个 `blob_read` 回读口——
 * 这正是"别另起一套"。
 */
import type {
  BackgroundProcesses,
  BackgroundReadResult,
  BackgroundSnapshot,
} from './background.js';
import {
  stringField,
  toolFailure,
  type Tool,
  type ToolContext,
  type ToolInputSchema,
  type ToolResult,
} from './types.js';

const ID_HINT = '后台进程 id（启动那次调用返回的 bg_ 开头的那串）。';

const OUTPUT_SCHEMA: ToolInputSchema = {
  properties: {
    id: { description: `${ID_HINT}不给就列出本会话上的全部后台进程。`, type: 'string' },
  },
  type: 'object',
};

const KILL_SCHEMA: ToolInputSchema = {
  properties: { id: { description: ID_HINT, type: 'string' } },
  required: ['id'],
  type: 'object',
};

const STATUS_TEXT: Readonly<Record<BackgroundSnapshot['status'], string>> = {
  running: '运行中',
  exited: '已退出',
  killed: '已收走',
  failed: '失败',
};

/** 一行摘要：状态、退出码、命令。清单与单条读用**同一份**，两处各写必然漂移。 */
function lineOf(entry: BackgroundSnapshot): string {
  const parts = [`${entry.id}：${STATUS_TEXT[entry.status]}`];
  if (entry.exitCode !== undefined && entry.exitCode !== null) {
    parts.push(`退出码 ${String(entry.exitCode)}`);
  }
  if (entry.reason !== undefined) {
    parts.push(entry.reason);
  }
  parts.push(`命令 ${entry.command}`);
  return parts.join('；');
}

function bodyOf(read: BackgroundReadResult): string {
  const sections = [lineOf(read)];
  if (read.dropped > 0) {
    /*
     * **丢了多少必须说出来。** 模型看到一段没有标记的日志只会当成全部，然后基于
     * 半截数据下结论——与溢出那条路径上的截断标记同一条理由（见 `store/spill.ts`
     * 里那段话）。**这里不是第二道截断**：本模块一个字都不截，丢弃发生在更早的地方
     * （进程边跑边吐、缓冲只留尾巴），这一行只是把已经发生的事如实说出来。
     */
    sections.push(`（缓冲上限内只留了最新的一段，更早的 ${String(read.dropped)} 个字符已丢弃）`);
  }
  sections.push(
    read.chunk === '' ? '--- 自上次读取以来没有新输出 ---' : `--- 新增输出 ---\n${read.chunk}`,
  );
  return sections.join('\n');
}

/**
 * 成功那一档：把**要返回给模型的那个 `output`** 原样发一份到进度通道，再把它交出去。
 *
 * 两处读的是同一个局部变量，因此不可能漂移——写成"通道发 A、返回 B"的话，屏幕上那行
 * 命令与模型读到的那行会在某次改动之后悄悄分家，而没有任何一处会报错。
 *
 * 通道**可缺省**（宿主不看进度时压根不注入）且**契约上不抛错**，所以这里用可选调用，
 * 不加任何兜底——加了反而会把"宿主的出口炸了"这件事吞掉。
 */
function deliver(context: ToolContext, result: ToolResult & { output: string }): ToolResult {
  context.progress?.(result.output);
  return result;
}

function missing(id: string): ReturnType<typeof toolFailure> {
  return toolFailure(
    'invalid-input',
    `没有 id 为 ${id} 的后台进程。用不带 id 的 BackgroundOutput 看看这条会话上还有哪些。`,
  );
}

function outputTool(background: BackgroundProcesses): Tool {
  return {
    description:
      '读一条后台进程自上次读取以来的新增输出与它此刻的状态；不给 id 就列出本会话上的全部后台进程。',
    inputSchema: OUTPUT_SCHEMA,
    name: 'BackgroundOutput',
    execute(input: unknown, context: ToolContext) {
      const id = stringField(input, 'id');
      if (id === undefined || id === '') {
        const listed = background.list();
        return Promise.resolve(
          deliver(context, {
            ok: true,
            output:
              listed.length === 0 ? '这条会话上没有后台进程。' : listed.map(lineOf).join('\n'),
          }),
        );
      }
      const read = background.read(id);
      if (read === undefined) {
        return Promise.resolve(missing(id));
      }
      return Promise.resolve(
        deliver(context, {
          ok: true,
          output: bodyOf(read),
          ...(read.exitCode === undefined ? {} : { exitCode: read.exitCode }),
        }),
      );
    },
  };
}

function killTool(background: BackgroundProcesses): Tool {
  return {
    description: '收走一条后台进程（连同它派生出去的整组进程）。',
    inputSchema: KILL_SCHEMA,
    name: 'BackgroundKill',
    execute(input: unknown, context: ToolContext) {
      const id = stringField(input, 'id');
      if (id === undefined || id === '') {
        return Promise.resolve(toolFailure('invalid-input', 'id 必须是非空字符串。'));
      }
      const killed = background.kill(id);
      if (killed === undefined) {
        return Promise.resolve(missing(id));
      }
      return Promise.resolve(deliver(context, { ok: true, output: lineOf(killed) }));
    },
  };
}

/** 这两个名字随注册表一起装，一起不装——没有注册表时它们指着一个不存在的东西。 */
export const BACKGROUND_TOOL_NAMES = ['BackgroundOutput', 'BackgroundKill'] as const;

export function createBackgroundTools(background: BackgroundProcesses): readonly Tool[] {
  return Object.freeze([outputTool(background), killTool(background)]);
}
