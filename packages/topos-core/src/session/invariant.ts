/**
 * 「模型可见即已记录」不变量（design §7 / D2）。
 *
 * > 任何进入模型请求的东西都必须能从日志重建。
 *
 * 这条是上下文注入 / 压缩 / 重放体系的地基：只要有一段内容能绕过日志进入模型，
 * fork 出来的会话、重放出来的历史、评测用的轨迹就全部与真实发生的事情对不上，
 * 而且**不会有任何报错**——这类漂移一旦发生，事后无从察觉。所以校验不是可选的辅助，
 * 而是装配模型请求的必经关卡（见 `request.ts`）。
 *
 * 校验分三层，任何一层不过都算违规：
 *
 * | 层 | 挡住什么 |
 * |---|---|
 * | 请求封印 | 手搓的请求对象、装配之后又被改过的请求 |
 * | 消息出身 | 手搓 / 强转 / 拷贝出来的消息（`provenance.ts` 的 `WeakSet` 身份） |
 * | 内容比对 | 戳是真的、但日志里已经找不到这段内容（日志被截断，或内容被改动） |
 *
 * 请求封印**不短路**：即使请求整体已经不可信，也要继续逐条指出是哪段内容没被记录——
 * spec 要求"指明是哪段内容未被记录"，一句"请求不可信"帮不到排查的人。
 * 只有会话对不上（拿 A 会话的投影去校验 B 会话的请求）才短路：此时逐条比对没有意义。
 *
 * 模式开关由调用方注入，**不读任何环境变量**：读环境变量会让"生产上到底开没开"
 * 变成一件测不出来的事，而这条不变量恰恰最需要能被测出来。
 */
import { digestOf, isMintedMessage, isSealedRequest } from './provenance.js';
import type {
  InvariantMode,
  InvariantReport,
  InvariantViolation,
  ModelMessage,
  ModelRequest,
  SessionId,
} from './types.js';
import type { ModelHistory } from './derive.js';

export const MODEL_VISIBLE_NOT_LOGGED = 'MODEL_VISIBLE_NOT_LOGGED';

export class ModelVisibleNotLoggedError extends Error {
  readonly code = MODEL_VISIBLE_NOT_LOGGED;
  readonly report: InvariantReport;

  constructor(report: InvariantReport) {
    super(`[${MODEL_VISIBLE_NOT_LOGGED}] ${describe(report)}`);
    this.name = 'ModelVisibleNotLoggedError';
    this.report = report;
  }
}

export interface InvariantOptions {
  /** 缺省 `strict`：不显式降级就抛错。降级是一个明确的决定，不该是缺省行为。 */
  readonly mode?: InvariantMode;
  /** 降级模式下的告警出口。不注入则退到 console——降级也绝不静默通过。 */
  readonly warn?: (report: InvariantReport) => void;
  /** 遥测出口：无论哪种模式，只要违规就打标记。 */
  readonly telemetry?: (report: InvariantReport) => void;
}

const EXCERPT_LIMIT = 80;

function excerptOf(message: ModelMessage): string {
  for (const block of message.content) {
    if (block.kind === 'text') {
      return block.text.length > EXCERPT_LIMIT
        ? `${block.text.slice(0, EXCERPT_LIMIT)}…`
        : block.text;
    }
  }
  const kinds = message.content.map((block) => block.kind).join(', ');
  return `<${message.role}: ${kinds === '' ? '空内容' : kinds}>`;
}

/** 内容键：**现算**摘要而非采信戳上带的那个，否则改内容就能连摘要一起改。 */
function contentKey(message: ModelMessage): string {
  return `${message.origin.seq}:${digestOf({ role: message.role, content: message.content })}`;
}

function checkMessage(
  message: ModelMessage,
  index: number,
  sessionId: SessionId,
  logged: ReadonlySet<string>,
): InvariantViolation | undefined {
  const base = { index, role: message.role, excerpt: excerptOf(message) };
  if (!isMintedMessage(message)) {
    return { ...base, code: 'message.unminted' };
  }
  if (message.origin.sessionId !== sessionId) {
    return { ...base, code: 'message.foreign-session', seq: message.origin.seq };
  }
  if (!logged.has(contentKey(message))) {
    return { ...base, code: 'message.not-in-log', seq: message.origin.seq };
  }
  return undefined;
}

function collect(request: ModelRequest, history: ModelHistory): InvariantViolation[] {
  if (request.sessionId !== history.sessionId) {
    return [
      {
        code: 'request.session-mismatch',
        index: -1,
        excerpt: `请求属于会话 ${request.sessionId}，拿来比对的投影属于会话 ${history.sessionId}`,
      },
    ];
  }

  const violations: InvariantViolation[] = [];
  if (!isSealedRequest(request)) {
    violations.push({
      code: 'request.unsealed',
      index: -1,
      excerpt: `请求对象不是装配器产出的（含 ${request.messages.length} 条消息）`,
    });
  }

  const logged = new Set(history.messages.map(contentKey));
  request.messages.forEach((message, index) => {
    const violation = checkMessage(message, index, request.sessionId, logged);
    if (violation !== undefined) {
      violations.push(violation);
    }
  });
  return violations;
}

function describe(report: InvariantReport): string {
  const details = report.violations
    .map((violation) => `#${violation.index} (${violation.code}) ${violation.excerpt}`)
    .join('；');
  return `会话 ${report.sessionId} 的模型请求有 ${report.violations.length} 处内容未能由日志重建：${details}`;
}

/** 缺省告警出口。经 `globalThis` 取用，避免与 `no-console` 规则打架；生产应注入自己的日志器。 */
function defaultWarn(report: InvariantReport): void {
  globalThis.console?.warn?.(`[${MODEL_VISIBLE_NOT_LOGGED}] ${describe(report)}`);
}

/**
 * 校验一次模型请求的全部内容都能由会话日志重建。
 *
 * @returns 校验通过返回 `undefined`；降级模式下返回违规报告（供调用方继续处理）。
 * @throws `ModelVisibleNotLoggedError` —— `strict` 模式（缺省）下发现违规即抛。
 */
export function assertModelVisibleLogged(
  request: ModelRequest,
  history: ModelHistory,
  options: InvariantOptions = {},
): InvariantReport | undefined {
  const violations = collect(request, history);
  if (violations.length === 0) {
    return undefined;
  }

  const report: InvariantReport = {
    sessionId: request.sessionId,
    violations,
    telemetry: {
      'topos.invariant.name': 'model_visible_logged',
      'topos.invariant.status': 'violated',
      'topos.invariant.violations': violations.length,
    },
  };

  // 遥测标记先打：strict 模式抛错之后就没机会打了，而"抛过错"同样值得被统计。
  options.telemetry?.(report);
  if ((options.mode ?? 'strict') === 'strict') {
    throw new ModelVisibleNotLoggedError(report);
  }
  (options.warn ?? defaultWarn)(report);
  return report;
}
