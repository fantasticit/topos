import { describe, expect, it } from 'vitest';

import { decodeClientFrame, decodeServerFrame, encodeFrame } from '@/protocol/codec';
import type { ClientFrame, ServerFrame } from '@/protocol/frames';
import {
  AGENT_REQUEST_TYPES,
  APPROVAL_DECISIONS,
  BOUNDARY_VIOLATION_KINDS,
  UNKNOWN_REQUEST_TYPE,
  VIOLATION_SOURCES,
  hasApprovalChannel,
  isKernelEnforced,
  isAgentRequestType,
  isApproved,
  isKnownAgentRequest,
  isUnknownAgentRequest,
  unknownAgentRequest,
} from '@/protocol/requests';
import type {
  AgentRequest,
  AgentRequestType,
  ApprovalDecision,
  BoundaryViolation,
  ReplyPayload,
} from '@/protocol/requests';
import { PROTOCOL_MINOR_VERSION, PROTOCOL_VERSION } from '@/protocol/version';

function assertNever(value: never): never {
  throw new Error(`未覆盖的请求分支：${JSON.stringify(value)}`);
}

/** 同 events 那边：逃生舱用保留字面量做判别值，穷尽性检查照旧生效。 */
function render(request: AgentRequest): string {
  switch (request.type) {
    case 'permission':
      return `permission:${request.violation.kind}`;
    case 'input':
      return `input:${request.prompt}`;
    case UNKNOWN_REQUEST_TYPE:
      return `unknown:${request.unknownType}`;
    default:
      return assertNever(request);
  }
}

describe('protocol/requests 请求面', () => {
  it('服务端请求只有权限审批与用户提问两种', () => {
    const permission: AgentRequest = {
      type: 'permission',
      violation: { kind: 'host.tool', tool: 'publish' },
    };
    const input: AgentRequest = { type: 'input', prompt: '选哪个？' };

    expect([permission.type, input.type]).toEqual(['permission', 'input']);
    expect([...AGENT_REQUEST_TYPES]).toEqual(['permission', 'input']);
  });
});

describe('protocol/requests 未知请求逃生舱', () => {
  it('逃生舱原样保留载荷，且不冒充已知类型', () => {
    const raw = { type: 'plugin.confirm', title: '继续？' };

    const request = unknownAgentRequest(raw.type, raw);

    expect(request).toEqual({
      type: UNKNOWN_REQUEST_TYPE,
      unknownType: 'plugin.confirm',
      payload: raw,
    });
    expect(isAgentRequestType(UNKNOWN_REQUEST_TYPE)).toBe(false);
    expect([isUnknownAgentRequest(request), isKnownAgentRequest(request)]).toEqual([true, false]);
  });

  it('穷尽 switch 覆盖两种已知请求与逃生舱', () => {
    const requests: AgentRequest[] = [
      { type: 'permission', violation: { kind: 'host.tool', tool: 'publish' } },
      { type: 'input', prompt: '继续？' },
      unknownAgentRequest('plugin.confirm', { type: 'plugin.confirm' }),
    ];

    expect(requests.map(render)).toEqual([
      'permission:host.tool',
      'input:继续？',
      'unknown:plugin.confirm',
    ]);
  });

  it('判别值集合 = 已知类型 + 逃生舱，缺一个键就编译不过', () => {
    const labels: Readonly<Record<AgentRequestType, string>> = {
      permission: '审批',
      input: '提问',
      [UNKNOWN_REQUEST_TYPE]: '未知',
    };
    const expected: string[] = [...AGENT_REQUEST_TYPES, UNKNOWN_REQUEST_TYPE];

    expect(Object.keys(labels).sort()).toEqual(expected.sort());
  });

  it('收到未知请求仍能作答：帧上的 id 还在，回一个 unavailable 即可', () => {
    // 应答载荷刻意不设逃生舱——"没有可用的应答通道"已经准确覆盖了这种情形。
    const reply: ReplyPayload = { type: 'input', outcome: 'unavailable' };

    expect(hasApprovalChannel('unavailable')).toBe(false);
    expect(reply.outcome).toBe('unavailable');
  });
});

describe('protocol/requests 审批四态', () => {
  it('四态齐全且互不相同', () => {
    expect([...APPROVAL_DECISIONS]).toEqual([
      'allowed-once',
      'rejected',
      'cancelled',
      'unavailable',
    ]);
    expect(new Set(APPROVAL_DECISIONS).size).toBe(4);
  });

  it.each<[ApprovalDecision, boolean]>([
    ['allowed-once', true],
    ['rejected', false],
    ['cancelled', false],
    ['unavailable', false],
  ])('isApproved(%s) === %s', (decision, expected) => {
    expect(isApproved(decision)).toBe(expected);
  });

  it('unavailable 表示无应答通道，与 rejected 是两件事', () => {
    expect(hasApprovalChannel('unavailable')).toBe(false);
    expect(hasApprovalChannel('rejected')).toBe(true);
    expect(hasApprovalChannel('cancelled')).toBe(true);
  });
});

describe('protocol/requests 结构化边界信息', () => {
  it('协议 25 传递宿主候选编号，并保留旧工作区授权字段', () => {
    const request: ServerFrame = {
      v: PROTOCOL_VERSION,
      vMinor: 25,
      runId: 'run-1',
      seq: 1,
      ts: 1,
      kind: 'request',
      id: 'req-approval',
      request: {
        type: 'permission',
        callId: 'call-shell',
        toolName: 'PowerShell',
        violation: {
          kind: 'command.exact',
          shell: 'powershell',
          command: 'Get-ChildItem',
          cwd: 'C:\\workspace',
          sandboxMode: 'danger-full-access',
        },
        candidates: [
          { id: 'once', action: 'allow', scope: 'call' },
          {
            id: 'workspace-command',
            action: 'allow',
            scope: 'workspace',
            matcher: {
              kind: 'command',
              shell: 'powershell',
              cwd: 'C:\\workspace',
              sandboxMode: 'danger-full-access',
              commandHash: 'a'.repeat(64),
            },
          },
        ],
      },
    };
    const reply: ClientFrame = {
      v: PROTOCOL_VERSION,
      vMinor: 25,
      runId: 'run-1',
      seq: 2,
      ts: 2,
      kind: 'reply',
      id: 'req-approval',
      payload: {
        type: 'permission',
        decision: 'allowed-once',
        candidateId: 'workspace-command',
        approvalScope: 'workspace',
      },
    };

    expect(PROTOCOL_MINOR_VERSION).toBeGreaterThanOrEqual(25);
    expect(decodeServerFrame(encodeFrame(request))).toMatchObject({
      ok: true,
      frame: { request: { candidates: [{ id: 'once' }, { id: 'workspace-command' }] } },
    });
    expect(decodeClientFrame(encodeFrame(reply))).toMatchObject({
      ok: true,
      frame: { payload: { candidateId: 'workspace-command', approvalScope: 'workspace' } },
    });
  });

  it('外部服务审批保留脱敏访问地址，工作区授权回复保留授权范围', () => {
    const request: ServerFrame = {
      v: PROTOCOL_VERSION,
      vMinor: PROTOCOL_MINOR_VERSION,
      runId: 'run-1',
      seq: 1,
      ts: 1,
      kind: 'request',
      id: 'req-1',
      request: {
        type: 'permission',
        violation: {
          kind: 'host.tool',
          tool: 'remote__documents__search',
          scope: 'external-service',
          address: 'https://127.0.0.1:9443/service',
        },
      },
    };
    const reply: ClientFrame = {
      v: PROTOCOL_VERSION,
      vMinor: PROTOCOL_MINOR_VERSION,
      runId: 'run-1',
      seq: 2,
      ts: 2,
      kind: 'reply',
      id: 'req-1',
      payload: {
        type: 'permission',
        decision: 'allowed-once',
        approvalScope: 'workspace',
      },
    };

    expect(decodeServerFrame(encodeFrame(request))).toMatchObject({
      ok: true,
      frame: { request: { violation: { address: 'https://127.0.0.1:9443/service' } } },
    });
    expect(decodeClientFrame(encodeFrame(reply))).toMatchObject({
      ok: true,
      frame: { payload: { approvalScope: 'workspace' } },
    });
  });

  it('边界类型是枚举，不是自由文本', () => {
    expect([...BOUNDARY_VIOLATION_KINDS]).toEqual([
      'path.outside',
      'path.changed',
      'command.exact',
      'network.egress',
      'delete.bulk',
      'host.tool',
      'tool.side-effect',
      'tool.unknown-side-effect',
      'quota',
    ]);
  });

  it.each<[string, BoundaryViolation]>([
    [
      'path.outside',
      { kind: 'path.outside', path: '/etc/hosts', workspaceRoot: '/ws', access: 'write' },
    ],
    ['network.egress', { kind: 'network.egress', host: 'ip', port: 443 }],
    ['delete.bulk', { kind: 'delete.bulk', count: 120, paths: ['/ws/a', '/ws/b'] }],
    ['host.tool', { kind: 'host.tool', tool: 'publish' }],
    ['quota', { kind: 'quota', resource: 'tokens', limit: 100, requested: 250 }],
  ])('%s 越界信息经编解码往返后字段完整保留', (_name, violation) => {
    const frame: ServerFrame = {
      v: PROTOCOL_VERSION,
      runId: 'run-1',
      seq: 1,
      ts: 1,
      kind: 'request',
      id: 'req-1',
      request: { type: 'permission', violation, callId: 'call-1' },
    };

    const decoded = decodeServerFrame(encodeFrame(frame));

    expect(decoded.ok).toBe(true);
    if (!decoded.ok || decoded.frame.kind !== 'request') {
      return;
    }
    expect(decoded.frame.request).toEqual({
      type: 'permission',
      violation,
      callId: 'call-1',
    });
  });
});

describe('protocol/requests 拒绝的来源（design D13）', () => {
  it('来源枚举只有两个：我们判定的，和内核说的', () => {
    expect([...VIOLATION_SOURCES]).toEqual(['policy', 'kernel']);
  });

  it('路径判定拒绝与内核强制拒绝在同一条边界上可区分', () => {
    const inferred: BoundaryViolation = {
      kind: 'path.outside',
      path: '/etc/hosts',
      workspaceRoot: '/ws',
      access: 'write',
      enforcedBy: 'policy',
    };
    const enforced: BoundaryViolation = { ...inferred, enforcedBy: 'kernel' };

    // 前者问用户"是否放行"有意义；后者问了也没用，除非放宽模式重新执行。
    expect([isKernelEnforced(inferred), isKernelEnforced(enforced)]).toEqual([false, true]);
  });

  it('缺省（老端不发这个字段）不得被当成内核强制——那会把一个可能误判的推断说成事实', () => {
    const legacy: BoundaryViolation = {
      kind: 'path.outside',
      path: '/etc/hosts',
      workspaceRoot: '/ws',
      access: 'write',
    };

    expect(legacy.enforcedBy).toBeUndefined();
    expect(isKernelEnforced(legacy)).toBe(false);
  });

  it('来源字段经编解码往返后保留，且老端解得开——次版本变更，不是破坏性变更', () => {
    const frame: ServerFrame = {
      v: PROTOCOL_VERSION,
      vMinor: PROTOCOL_MINOR_VERSION,
      runId: 'run-1',
      seq: 1,
      ts: 1,
      kind: 'request',
      id: 'req-1',
      request: {
        type: 'permission',
        violation: {
          kind: 'path.outside',
          path: '/etc/hosts',
          workspaceRoot: '/ws',
          access: 'write',
          enforcedBy: 'kernel',
        },
      },
    };

    const decoded = decodeServerFrame(encodeFrame(frame));

    expect(decoded.ok).toBe(true);
    if (
      !decoded.ok ||
      decoded.frame.kind !== 'request' ||
      decoded.frame.request.type !== 'permission'
    ) {
      return;
    }
    expect(decoded.frame.request.violation).toEqual({
      kind: 'path.outside',
      path: '/etc/hosts',
      workspaceRoot: '/ws',
      access: 'write',
      enforcedBy: 'kernel',
    });
    // 次版本被抬到 1：本端多发了 enforcedBy，老端忽略它即可。
    expect(PROTOCOL_MINOR_VERSION).toBeGreaterThanOrEqual(1);
  });

  it('内核拒绝可以出现在别的边界类型上，不是 path.outside 专属', () => {
    const egress: BoundaryViolation = {
      kind: 'network.egress',
      host: 'ip',
      enforcedBy: 'kernel',
    };

    expect(isKernelEnforced(egress)).toBe(true);
  });
});

describe('结构化输入请求的次版本字段', () => {
  it('URL、多选选项与多选答案经编解码完整保留', () => {
    const request: ServerFrame = {
      v: PROTOCOL_VERSION,
      vMinor: PROTOCOL_MINOR_VERSION,
      runId: 'run-input',
      seq: 1,
      ts: 1,
      kind: 'request',
      id: 'input-1',
      request: {
        type: 'input',
        prompt: '选择标签',
        url: 'https://127.0.0.1/authorize',
        multiple: true,
        allowCustom: true,
        choices: [
          { id: 'a', label: 'A' },
          { id: 'b', label: 'B' },
        ],
      },
    };
    const reply: ClientFrame = {
      v: PROTOCOL_VERSION,
      vMinor: PROTOCOL_MINOR_VERSION,
      runId: 'run-input',
      seq: 1,
      ts: 2,
      kind: 'reply',
      id: 'input-1',
      payload: { type: 'input', outcome: 'answered', choiceIds: ['a', 'b'] },
    };

    expect(decodeServerFrame(encodeFrame(request))).toEqual({ ok: true, frame: request });
    expect(decodeClientFrame(encodeFrame(reply))).toEqual({ ok: true, frame: reply });
  });
});
