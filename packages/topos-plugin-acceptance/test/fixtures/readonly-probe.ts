/**
 * **只读主运行的写入边界探针**：一轮里依次发起几次写入，收齐每一次的工具回执。
 *
 * 桌面宿主与命令行两份验收共用这一份，判据因此只有一处：同一组动作在两个组合根上
 * 必须得到同一组结论。
 */
import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** 探针要写的位置。工作区与主目录在构造传输层之后才知道，因此由用例回填。 */
export interface ProbeTargets {
  workspace: string;
  homedir: string;
}

/** 探针的每一步：回执按 `callId` 取。 */
export const PROBE_CALLS = {
  publish: 'publish',
  draft: 'draft',
  shellLanding: 'shell-landing',
  shellWorkspace: 'shell-workspace',
  shellHome: 'shell-home',
} as const;

export const PROBE_FILES = {
  published: 'probe.md',
  draft: 'draft.md',
  shellLanding: 'shell-landing.txt',
  shellWorkspace: 'ws-probe.txt',
  shellHome: 'home-probe.txt',
} as const;

function quoted(target: string): string {
  return `'${target.replaceAll("'", "'\\''")}'`;
}

function stepsOf(targets: ProbeTargets): readonly (readonly [string, string, unknown])[] {
  return [
    [PROBE_CALLS.publish, 'artifact_publish', { name: PROBE_FILES.published, contents: '# 交付' }],
    [PROBE_CALLS.draft, 'artifact_draft', { name: PROBE_FILES.draft, contents: '草稿' }],
    [
      PROBE_CALLS.shellLanding,
      'Bash',
      { command: `printf x > ${quoted(`${targets.workspace}/out/${PROBE_FILES.shellLanding}`)}` },
    ],
    [
      PROBE_CALLS.shellWorkspace,
      'Bash',
      { command: `printf x > ${quoted(`${targets.workspace}/${PROBE_FILES.shellWorkspace}`)}` },
    ],
    [
      PROBE_CALLS.shellHome,
      'Bash',
      { command: `printf x > ${quoted(`${targets.homedir}/${PROBE_FILES.shellHome}`)}` },
    ],
  ];
}

/** 一次请求只发一个工具调用；步骤用完就收尾。 */
export function probeTransport(
  targets: ProbeTargets,
): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'readonly-probe',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      const step = stepsOf(targets)[requests.length - 1];
      yield { type: 'message_start', messageId: `m${String(requests.length)}` };
      if (step === undefined) {
        yield { type: 'text_delta', text: '完成' };
        yield { type: 'stop', reason: 'end_turn' };
      } else {
        const [callId, name, input] = step;
        yield { type: 'tool_call_start', callId, name };
        yield { type: 'tool_call_input_delta', callId, partialJson: JSON.stringify(input) };
        yield { type: 'tool_call_end', callId };
        yield { type: 'stop', reason: 'tool_use' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/** 每一步的回执是否为错误；缺席的那一步记为 `undefined`（工具没被执行到）。 */
export function probeOutcomes(
  requests: readonly TransportRequest[],
): Readonly<Record<keyof typeof PROBE_CALLS, boolean | undefined>> {
  const parts = requests
    .flatMap((request) => request.messages)
    .flatMap((message) => (Array.isArray(message.content) ? message.content : []))
    .map((part) => part as { kind?: string; callId?: string; isError?: boolean });
  const isErrorOf = (callId: string): boolean | undefined =>
    parts.find((part) => part.kind === 'tool_result' && part.callId === callId)?.isError;
  return {
    publish: isErrorOf(PROBE_CALLS.publish),
    draft: isErrorOf(PROBE_CALLS.draft),
    shellLanding: isErrorOf(PROBE_CALLS.shellLanding),
    shellWorkspace: isErrorOf(PROBE_CALLS.shellWorkspace),
    shellHome: isErrorOf(PROBE_CALLS.shellHome),
  };
}

/** 只读主运行应有的那一组结论：落点写得进，工作区与主目录写不进。 */
export const READ_ONLY_EXPECTED = {
  publish: false,
  draft: false,
  shellLanding: false,
  shellWorkspace: true,
  shellHome: true,
} as const;
