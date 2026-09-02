/**
 * 非交互模式的纯文本输出。
 *
 * 与 TUI **共用同一份视图事件**，只是排版方式不同：没有静态区、没有活跃区，
 * 每条事件就是一行、写完就走。这不是"简化版界面"，而是管道对面那个消费者
 * 真正需要的形态——它要的是可 grep 的行，不是会被重绘覆盖的画面。
 *
 * 一条规矩：**结局的措辞不许合并**。「不可用」与「拒绝」在这里必须是两句不同的话，
 * 否则非交互模式下的用户会以为自己（或某条策略）否决了什么，从而去改一个
 * 根本不存在的决定。
 */
import { artifactGetCommand, artifactHeadline, supersededText } from '../render/artifact.js';
import {
  ARTIFACT_BADGE,
  BOUNDARY_LABELS,
  NOTE_BADGES,
  PROGRESS_GLYPH,
  PROMPT_BADGES,
  RUN_BADGES,
  TOOL_BADGES,
  badgeSymbol,
} from '../render/theme.js';
import type { ViewEvent } from '../render/types.js';

function withDetail(head: string, detail: string | undefined): string {
  return detail === undefined || detail === '' ? head : `${head}  ${detail}`;
}

/**
 * 正文是多行时，附注**另起一行**。
 *
 * `withDetail` 用两个空格把附注贴在 `head` 末尾，而 `head` 只有一行时那个末尾就是
 * 整条的末尾。子代理的报告是全仓第一条多行 note（`view/translate.ts` 原样透传报告
 * 正文），贴在末尾等于把 `subagent.report` 这个码粘在结论最后一行的行尾，读起来像
 * 结论的一部分。
 *
 * **另起一行有先例**：`artifact-published` 的取回命令就是这么摆的，理由一样——
 * 管道对面那个人要整行复制走，与别的东西拼在同一行就复制不成。缩进也照抄它那三格。
 */
function withDetailBelow(head: string, detail: string | undefined): string {
  return detail === undefined || detail === '' ? head : `${head}\n   ${detail}`;
}

/**
 * 一条视图事件对应的行。返回 `undefined` 表示"这条不值得占一行"。
 *
 * 文本增量不逐条打印：非交互模式下每个增量一行会把一段话拆成几百行。
 * 整段文本在**结束信号**到达时一次性打印——这正是显式结束信号带来的好处，
 * 增补之前只能靠推断，因而只能逐条打。
 */
export function plainLine(event: ViewEvent, ascii: boolean): string | undefined {
  switch (event.kind) {
    case 'tool-started':
      return withDetail(`▶ ${event.name}`, event.detail);
    case 'tool-progress':
      return `  › ${event.text.replace(/\s+$/u, '')}`;
    case 'tool-finished': {
      const badge = TOOL_BADGES[event.outcome];
      const duration = event.durationMs === undefined ? '' : ` ${event.durationMs}ms`;
      // 收尾行上的工具名**直接来自事件**：`tool.finished` 现在与 `kind` 一样
      // 重复携带 `name`。此前只能由打印器按 `callId` 自己记一张表，而续传后
      // 才接进来的消费者压根没见过 `tool.started`，那张表必然是空的——
      // 于是收尾行退化成一串 `call_00_xxxx`。名字缺席（老发送端）时才回落到标识。
      return withDetail(
        `${badgeSymbol(badge, ascii)} ${event.name ?? event.callId} ${badge.label}${duration}`,
        event.detail,
      );
    }
    case 'artifact-published': {
      const arrow = ascii ? PROGRESS_GLYPH.ascii : PROGRESS_GLYPH.glyph;
      // 取回命令**另起一行**：管道对面那个人照样要把它整行复制走，
      // 与命令拼在同一行的话，粘出来的是一条跑不动的东西。
      return (
        `${badgeSymbol(ARTIFACT_BADGE, ascii)} ${ARTIFACT_BADGE.label}  ` +
        `${artifactHeadline(event.name, event.bytes)}\n` +
        `   ${arrow} ${artifactGetCommand(event.id)}`
      );
    }
    case 'artifact-superseded':
      return `${badgeSymbol(NOTE_BADGES.info, ascii)} ${supersededText(event.id, event.by)}`;
    case 'note': {
      const badge = NOTE_BADGES[event.level];
      const head = `${badgeSymbol(badge, ascii)} ${event.text}`;
      // 单行正文的形态一字不变（既有的每一条通知都是单行）；多行的把码挪到自己那一行。
      return event.text.includes('\n')
        ? withDetailBelow(head, event.code)
        : withDetail(head, event.code);
    }
    case 'prompt-opened': {
      const body = event.prompt.body;
      return body.kind === 'approval'
        ? `? 需要确认：${BOUNDARY_LABELS[body.boundary.kind]} ${body.boundary.subject}`
        : `? ${body.question}`;
    }
    case 'prompt-closed': {
      const badge = PROMPT_BADGES[event.outcome];
      return withDetail(`${badgeSymbol(badge, ascii)} ${badge.label}`, event.detail);
    }
    case 'run-finished': {
      const badge = RUN_BADGES[event.outcome];
      return withDetail(
        `${badgeSymbol(badge, ascii)} ${badge.label} · ${event.summary.turns} 轮 · ` +
          `入 ${event.summary.inputTokens} / 出 ${event.summary.outputTokens} · ` +
          `${event.summary.wallMs}ms`,
        event.detail,
      );
    }
    default:
      return undefined;
  }
}

export interface PlainPrinter {
  handle(event: ViewEvent): void;
}

/**
 * 攒着文本、到结束信号才成段打印。
 *
 * 攒的只有**未收尾的那一段**（每通道至多一段，协议保证），因此它的内存占用
 * 与会话长度无关——与 TUI 的活跃区是同一条纪律，只是这里没有重绘成本，
 * 有的是"一段话被拆成几百行"的可读性成本。
 *
 * 思考通道不打印：非交互模式的消费者要的是答案，而思考的体量常是答案的几倍。
 */
export function createPlainPrinter(write: (line: string) => void, ascii: boolean): PlainPrinter {
  const buffers = new Map<string, string>();

  const flush = (channel: string): void => {
    const text = buffers.get(channel) ?? '';
    buffers.delete(channel);
    if (channel === 'answer' && text !== '') {
      write(text);
    }
  };

  return {
    handle(event: ViewEvent): void {
      if (event.kind === 'text') {
        buffers.set(event.channel, `${buffers.get(event.channel) ?? ''}${event.text}`);
        return;
      }
      if (event.kind === 'text-end') {
        flush(event.channel);
        return;
      }
      // 异常路径没有结束信号，由终态兜底冲刷——与 `render/model.ts` 同一条兜底。
      if (event.kind === 'run-finished') {
        for (const channel of [...buffers.keys()]) {
          flush(channel);
        }
      }
      // 打印器不再持有任何按 `callId` 的表：名字随收尾事件一起到，
      // 于是这块状态连同它的生命周期问题（何时删、会不会随会话长度长大）一并消失。
      const line = plainLine(event, ascii);
      if (line !== undefined) {
        write(line);
      }
    },
  };
}
