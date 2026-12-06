/**
 * 模型失败的出处与模型组自动换源（U01 · C4 / S3）。
 *
 * 两件事收在传输层这一处：
 *
 *  - **出处**：失败往上抛之前贴上来源快照与模型名（`ModelError.origin`）。只有宿主手里
 *    有来源档案，核心循环与界面都答不出「是哪个来源拒绝了请求」。快照取调用当时的名字，
 *    历史记录不拿当前档案反填。
 *  - **换源**：模型组只在密钥无效 / 额度用尽 / 请求受限 / 连接失败四类失败、且这一次还
 *    一个分块都没交付时换下一个可用成员，并在过程记录里留一行（T019）。候选耗尽时把依次
 *    尝试过的来源与原因带在出处里（T024 / T025）。换过之后本轮一直用新成员，不回头。
 */
import {
  classifyFailure,
  ModelError,
  type FailureCategory,
  type ModelTransport,
  type TransportContext,
  type TransportRequest,
} from '@topos/core';
import type { AgentEvent, FailureOrigin } from '@topos/core/protocol';

/** 一个可用候选：来源快照、端点上的模型名与它自己的传输层。 */
export interface FailoverCandidate {
  readonly sourceKey: string;
  readonly sourceTitle: string;
  readonly model: string;
  readonly transport: ModelTransport;
}

export interface FailoverOptions {
  readonly candidates: readonly FailoverCandidate[];
  /** 模型组名；单一模型时缺省，此时只贴出处、不换源。 */
  readonly groupTitle?: string | undefined;
  /** 换源那一行的出口（过程记录）。 */
  readonly notice?: ((event: AgentEvent) => void) | undefined;
}

/** 换源原因短语（T020–T023）。只有这四类换源。 */
const FAILOVER_REASONS: Partial<Record<FailureCategory, string>> = {
  auth: '密钥无效',
  'quota-exhausted': '额度已用尽',
  'rate-limit': '请求受限',
  network: '连接失败',
};

export const MODEL_FALLBACK_NOTICE_CODE = 'MODEL_FALLBACK';

export function failoverReasonOf(category: FailureCategory): string | undefined {
  return FAILOVER_REASONS[category];
}

interface FailoverState {
  index: number;
  readonly tried: { sourceTitle: string; reason: string }[];
}

function originOf(
  options: FailoverOptions,
  state: FailoverState,
  candidate: FailoverCandidate,
): FailureOrigin {
  const exhausted =
    options.groupTitle !== undefined &&
    options.candidates.length > 1 &&
    state.tried.length === options.candidates.length;
  return {
    sourceKey: candidate.sourceKey,
    sourceTitle: candidate.sourceTitle,
    model: candidate.model,
    ...(exhausted
      ? { group: { title: options.groupTitle!, tried: state.tried.map((one) => ({ ...one })) } }
      : {}),
  };
}

/**
 * 一次失败之后：能换就换（返回 `true`），不能换就返回贴好出处的错误。
 * 换源判据只看类别与「还没交付」，不认任何具体来源。
 */
function settleFailure(
  options: FailoverOptions,
  state: FailoverState,
  error: unknown,
  delivered: boolean,
): true | ModelError {
  const candidate = options.candidates[state.index]!;
  const { error: classified, category } = classifyFailure(error);
  const reason = failoverReasonOf(category);
  const grouped = options.groupTitle !== undefined && options.candidates.length > 1;
  if (grouped && reason !== undefined && !delivered && state.tried.length <= state.index) {
    state.tried.push({ sourceTitle: candidate.sourceTitle, reason });
    const next = options.candidates[state.index + 1];
    if (next !== undefined) {
      state.index += 1;
      options.notice?.({
        type: 'notice',
        level: 'info',
        code: MODEL_FALLBACK_NOTICE_CODE,
        message: `${candidate.sourceTitle} 请求失败（${reason}），已改用 ${next.sourceTitle} 继续本轮。`,
      });
      return true;
    }
  }
  return classified.withContext({ origin: originOf(options, state, candidate) });
}

function requestFor(request: TransportRequest, candidate: FailoverCandidate, first: boolean) {
  // 首个候选用循环给的模型名原样透传；换源后换成该成员自己的模型名。
  return first ? request : { ...request, model: candidate.model };
}

export function createFailoverTransport(options: FailoverOptions): ModelTransport {
  const first = options.candidates[0];
  if (first === undefined) {
    throw new Error('换源传输层至少需要一个候选。');
  }
  const state: FailoverState = { index: 0, tried: [] };
  const stream = async function* (request: TransportRequest, context: TransportContext) {
    for (;;) {
      const candidate = options.candidates[state.index]!;
      if (candidate.transport.stream === undefined) {
        throw new ModelError(
          'MODEL_TRANSPORT_UNUSABLE',
          `传输层 ${candidate.transport.id} 不支持流式。`,
        );
      }
      let delivered = false;
      try {
        for await (const chunk of candidate.transport.stream(
          requestFor(request, candidate, state.index === 0),
          context,
        )) {
          delivered = true;
          yield chunk;
        }
        return;
      } catch (error: unknown) {
        const settled = settleFailure(options, state, error, delivered);
        if (settled !== true) {
          throw settled;
        }
      }
    }
  };
  const complete = async (request: TransportRequest, context: TransportContext) => {
    for (;;) {
      const candidate = options.candidates[state.index]!;
      if (candidate.transport.complete === undefined) {
        throw new ModelError(
          'MODEL_TRANSPORT_UNUSABLE',
          `传输层 ${candidate.transport.id} 不支持非流式。`,
        );
      }
      try {
        return await candidate.transport.complete(
          requestFor(request, candidate, state.index === 0),
          context,
        );
      } catch (error: unknown) {
        const settled = settleFailure(options, state, error, false);
        if (settled !== true) {
          throw settled;
        }
      }
    }
  };
  return {
    ...first.transport,
    id: first.transport.id,
    ...(first.transport.stream === undefined ? {} : { stream }),
    ...(first.transport.complete === undefined ? {} : { complete }),
  };
}
