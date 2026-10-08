/**
 * 请求帧 ↔ 应答面（tasks 第 4 节）。
 *
 * 本文件守的是一句话：**「不可用」不是「拒绝」。**
 *
 * 「不可用」说的是没有可用的应答通道，「拒绝」说的是问过了、被否了。合并两者，
 * 无人值守环境就永远表现得像被人否决过，调用方也就无从选择"降级执行"或"挂起等人"。
 *
 * 另一条同样重要：**答案与请求对不上号时只许往安全的方向倒**。
 * 一个串台的"同意"比没有审批更危险——它是一次以为自己被授权了的越界。
 *
 * 边界事实这边只验**结构化投影**：协议明说界面无需解析自由文本即可渲染，
 * 因此这里检查的是"主对象与次要事实各归各位"，而不是拼出来的句子长什么样。
 */
import { describe, expect, it } from 'vitest';
import type {
  BoundaryViolation,
  PermissionRequest,
  ReplyPayload,
  RequestFrame,
} from '@topos/core/protocol';

import {
  admitRequest,
  boundaryViewOf,
  promptOutcomeOf,
  replyDetailOf,
  replyPayloadOf,
  unavailableReplyOf,
} from '@/view/requests.js';
import { PROMPT_OUTCOMES } from '@/render/types.js';
import type { PromptBody } from '@/render/types.js';
import { applyPromptKey } from '@/render/prompt.js';

const HEAD = { v: 2, vMinor: 3, runId: 'r1', seq: 1, ts: 1_700_000_000_000 } as const;

function frame(request: RequestFrame['request'], id = 'req-1'): RequestFrame {
  return { ...HEAD, kind: 'request', id, request };
}

const APPROVAL: PromptBody = {
  kind: 'approval',
  boundary: {
    kind: 'path-outside',
    subject: '/etc/hosts',
    detail: '/ws',
    access: 'write',
    enforcedBy: 'policy',
  },
  toolName: 'Bash',
  callId: 'c1',
};

const INPUT: PromptBody = {
  kind: 'input',
  question: '选一个',
  choices: [{ id: 'left', label: '左' }],
  allowCustom: false,
  multiple: false,
  multiline: false,
  defaultValue: undefined,
};

describe('边界事实的结构化投影', () => {
  it('新增四类原因投影原始目标与次要事实，不退化为空白边界', () => {
    const command = 'printf "one"\nprintf "two"';
    const boundaries: readonly BoundaryViolation[] = [
      { kind: 'command.exact', command, shell: 'bash', cwd: '/ws', sandboxMode: 'read-only' },
      { kind: 'path.changed', approvedPath: '/old', currentPath: '/new', access: 'write' },
      { kind: 'tool.side-effect', tool: 'Writer', effect: 'write' },
      { kind: 'tool.unknown-side-effect', tool: 'Opaque', inputHash: 'a'.repeat(64) },
    ];
    const views = boundaries.map(boundaryViewOf);
    expect(views.map((view) => view.subject)).toEqual([command, '/new', 'Writer', 'Opaque']);
    expect(views.map((view) => view.kind)).toEqual([
      'command-exact',
      'path-changed',
      'tool-side-effect',
      'tool-unknown-side-effect',
    ]);
    expect(views[1]?.access).toBe('write');
    expect(views[1]?.detail).toBe('/old');
  });
  it('五种边界各自的主对象与次要事实各归各位', () => {
    const violations: readonly BoundaryViolation[] = [
      { kind: 'path.outside', path: '/etc/hosts', workspaceRoot: '/ws', access: 'write' },
      { kind: 'network.egress', host: 'internal-host', port: 8443, protocol: 'https' },
      { kind: 'delete.bulk', root: '/ws/tmp', paths: ['/ws/tmp/a'], count: 42 },
      { kind: 'host.tool', tool: 'HostThing', scope: 'workspace' },
      { kind: 'quota', resource: 'tokens', requested: 10, limit: 5 },
    ];

    expect(violations.map((violation) => boundaryViewOf(violation).subject)).toEqual([
      '/etc/hosts',
      'internal-host',
      '/ws/tmp',
      'HostThing',
      'tokens',
    ]);
    expect(violations.map((violation) => boundaryViewOf(violation).detail)).toEqual([
      '/ws',
      '8443',
      '42',
      'workspace',
      '10/5',
    ]);
  });

  it('出网没给端口时退到协议名——次要事实宁可换一种，也不要留空', () => {
    expect(boundaryViewOf({ kind: 'network.egress', host: 'h', protocol: 'ssh' }).detail).toBe(
      'ssh',
    );
  });

  it('批量删除没给根时退到第一条路径，一条都没有时也不崩', () => {
    expect(boundaryViewOf({ kind: 'delete.bulk', paths: ['/a', '/b'], count: 2 }).subject).toBe(
      '/a',
    );
    expect(boundaryViewOf({ kind: 'delete.bulk', paths: [], count: 0 }).subject).toBe('');
  });

  it('只有越界写读才带读写标记，别的边界不硬安一个', () => {
    expect(boundaryViewOf({ kind: 'host.tool', tool: 'T' }).access).toBeUndefined();
    expect(
      boundaryViewOf({ kind: 'path.outside', path: '/p', workspaceRoot: '/ws', access: 'read' })
        .access,
    ).toBe('read');
  });

  it('外部服务审批优先呈现脱敏访问地址', () => {
    expect(
      boundaryViewOf({
        kind: 'host.tool',
        tool: 'remote__documents__search',
        scope: 'external-service',
        address: 'https://127.0.0.1:9443/service',
      }).detail,
    ).toBe('https://127.0.0.1:9443/service');
  });

  it('认不出的边界类别降级成 other，而不是丢掉整次审批', () => {
    const unknown = { kind: 'something.new', enforcedBy: 'kernel' } as unknown as BoundaryViolation;

    expect(boundaryViewOf(unknown)).toEqual({
      kind: 'other',
      subject: '',
      detail: undefined,
      access: undefined,
      enforcedBy: 'kernel',
    });
  });

  it('判定来源原样带上：`kernel` 说明系统已经拦下了，问用户放行也没用', () => {
    expect(
      boundaryViewOf({
        kind: 'path.outside',
        path: '/p',
        workspaceRoot: '/ws',
        access: 'write',
        enforcedBy: 'kernel',
      }).enforcedBy,
    ).toBe('kernel');
  });
});

describe('请求受理', () => {
  it('多选请求从协议投影到按键作答，再生成带 choiceIds 的回复', () => {
    const admission = admitRequest(
      frame({
        type: 'input',
        prompt: '选择标签',
        multiple: true,
        choices: [
          { id: 'a', label: '甲' },
          { id: 'b', label: '乙' },
        ],
      }),
    );
    expect(admission.verdict).toBe('prompt');
    if (admission.verdict !== 'prompt') {
      return;
    }
    const body = admission.prompt.body;
    expect(body.kind).toBe('input');
    const typed = applyPromptKey(admission.prompt, '', '1,2', {
      escape: false,
      return: false,
      backspace: false,
      delete: false,
    });
    const submitted = applyPromptKey(admission.prompt, typed.draft ?? '', '', {
      escape: false,
      return: true,
      backspace: false,
      delete: false,
    });

    expect(submitted.answer).toBeDefined();
    expect(replyPayloadOf(body, submitted.answer!)).toEqual({
      type: 'input',
      outcome: 'answered',
      value: '甲、乙',
      choiceIds: ['a', 'b'],
    });
  });

  it('权限请求变成一道审批题，id 原样带着——应答帧靠它回指', () => {
    const admission = admitRequest(
      frame({
        type: 'permission',
        violation: { kind: 'path.outside', path: '/p', workspaceRoot: '/ws', access: 'write' },
        toolName: 'Bash',
        callId: 'c9',
      }),
    );

    expect(admission.verdict).toBe('prompt');
    expect(admission.verdict === 'prompt' ? admission.prompt.id : '').toBe('req-1');
  });

  it('提问请求带上选项与默认值，没给选项就是自由输入题', () => {
    const withChoices = admitRequest(
      frame({
        type: 'input',
        prompt: '选',
        choices: [{ id: 'a', label: '甲' }],
        allowCustom: true,
        multiple: true,
        multiline: true,
      }),
    );
    const free = admitRequest(frame({ type: 'input', prompt: '写点什么', defaultValue: '缺省' }));

    expect(withChoices.verdict === 'prompt' ? withChoices.prompt.body : undefined).toEqual({
      kind: 'input',
      question: '选',
      choices: [{ id: 'a', label: '甲' }],
      allowCustom: true,
      multiple: true,
      multiline: true,
      defaultValue: undefined,
    });
    expect(free.verdict === 'prompt' ? free.prompt.body : undefined).toEqual({
      kind: 'input',
      question: '写点什么',
      choices: [],
      allowCustom: false,
      multiple: false,
      multiline: false,
      defaultValue: '缺省',
    });
  });

  it('URL 提问保留待访问地址，命令行不会把授权入口丢掉', () => {
    const admission = admitRequest(
      frame({ type: 'input', prompt: '完成授权后确认', url: 'https://localhost/authorize' }),
    );

    expect(admission.verdict === 'prompt' ? admission.prompt.body : undefined).toMatchObject({
      kind: 'input',
      url: 'https://localhost/authorize',
    });
  });

  it('不认识的请求类型单列，并立刻回一个「不可用」——不画成一道选择题', () => {
    const admission = admitRequest(
      frame({ type: 'unknown', unknownType: 'biometrics' } as unknown as RequestFrame['request']),
    );

    // 画成「[a] 允许 [d] 拒绝」，用户按下的键就成了对**另一件事**的答复。
    expect(admission.verdict).toBe('unsupported');
    expect(admission.verdict === 'unsupported' ? admission.reply : undefined).toEqual({
      type: 'input',
      outcome: 'unavailable',
    });
  });
});

describe('答案 → 应答载荷', () => {
  it('三个可按的结局各自映射到协议裁决', () => {
    const decisions = (['allow', 'reject', 'cancel'] as const).map((choice) =>
      replyPayloadOf(APPROVAL, { kind: 'approval', choice }),
    );

    expect(decisions).toEqual([
      { type: 'permission', decision: 'allowed-once' },
      { type: 'permission', decision: 'rejected' },
      { type: 'permission', decision: 'cancelled' },
    ]);
  });

  it('结构化授权只回传宿主提供的候选编号', () => {
    const request: PermissionRequest = {
      type: 'permission',
      violation: {
        kind: 'command.exact',
        shell: 'bash',
        cwd: '/ws',
        command: 'echo ok',
        sandboxMode: 'danger-full-access',
      },
      toolName: 'Bash',
      approvalMode: 'standard',
      approvalModeSource: 'workspace-override',
      effect: 'process',
      target: {
        kind: 'command',
        shell: 'bash',
        cwd: '/ws',
        sandboxMode: 'danger-full-access',
        commandHash: 'a'.repeat(64),
      },
      candidates: [
        { id: 'allow-call', action: 'allow', scope: 'call' },
        {
          id: 'allow-workspace',
          action: 'allow',
          scope: 'workspace',
          matcher: {
            kind: 'command',
            shell: 'bash',
            cwd: '/ws',
            sandboxMode: 'danger-full-access',
            commandHash: 'a'.repeat(64),
          },
        },
      ],
    };
    const admitted = admitRequest(frame(request));
    if (admitted.verdict !== 'prompt' || admitted.prompt.body.kind !== 'approval') {
      throw new Error('审批请求未进入审批面板');
    }

    expect((admitted.prompt.body.candidates ?? []).map((candidate) => candidate.id)).toEqual([
      'allow-call',
      'allow-workspace',
    ]);
    expect(
      replyPayloadOf(admitted.prompt.body, {
        kind: 'approval',
        choice: 'allow-workspace',
        candidateId: 'allow-workspace',
      }),
    ).toEqual({
      type: 'permission',
      decision: 'allowed-once',
      candidateId: 'allow-workspace',
    });
  });

  it('通配授权使用独立键位并回传对应编号，不会误选精确授权', () => {
    const matcher = {
      kind: 'command-pattern',
      shell: 'powershell',
      cwd: 'C:/project',
      sandboxMode: 'danger-full-access',
      patterns: ['Get-Content *'],
    } as const;
    const request: PermissionRequest = {
      type: 'permission',
      violation: { kind: 'tool.side-effect', tool: 'PowerShell', effect: 'process' },
      candidates: [
        { id: 'exact', action: 'allow', scope: 'workspace' },
        { id: 'pattern-task', action: 'allow', scope: 'session', matcher },
        { id: 'pattern-workspace', action: 'allow', scope: 'workspace', matcher },
        { id: 'pattern-deny', action: 'deny', scope: 'workspace', matcher },
      ],
    };
    const admitted = admitRequest(frame(request));
    if (admitted.verdict !== 'prompt' || admitted.prompt.body.kind !== 'approval') {
      throw new Error('需要审批夹具');
    }
    const candidates = admitted.prompt.body.candidates!;
    expect(new Set(candidates.map((candidate) => candidate.key)).size).toBe(candidates.length);
    for (const candidate of candidates) {
      expect(
        replyPayloadOf(admitted.prompt.body, {
          kind: 'approval',
          choice: candidate.choice,
          candidateId: candidate.id,
        }),
      ).toMatchObject({ candidateId: candidate.id, decision: candidate.decision });
    }
  });

  it('外部服务范围候选使用独立键位，避免与单工具工作区授权冲突', () => {
    const request: PermissionRequest = {
      type: 'permission',
      violation: {
        kind: 'tool.side-effect',
        tool: 'remote__documents__search',
        effect: 'external',
      },
      candidates: [
        {
          id: 'allow-tool',
          action: 'allow',
          scope: 'workspace',
          matcher: {
            kind: 'external-tool',
            provider: 'fixture-provider',
            service: 'remote',
            tool: 'remote__documents__search',
            configDigest: 'digest-1',
          },
        },
        {
          id: 'allow-service',
          action: 'allow',
          scope: 'workspace',
          matcher: {
            kind: 'external-tool',
            provider: 'fixture-provider',
            service: 'remote',
            configDigest: 'digest-1',
          },
        },
      ],
    };
    const admitted = admitRequest(frame(request));
    if (admitted.verdict !== 'prompt' || admitted.prompt.body.kind !== 'approval') {
      throw new Error('审批请求未进入审批面板');
    }

    expect(admitted.prompt.body.candidates).toEqual([
      expect.objectContaining({ id: 'allow-tool', key: 'w' }),
      expect.objectContaining({
        id: 'allow-service',
        key: 's',
        label: expect.stringContaining('整项服务'),
      }),
    ]);
  });

  it('审批面板上答了一个提问的答案：按取消处置，绝不按允许', () => {
    expect(
      replyPayloadOf(APPROVAL, {
        kind: 'input',
        outcome: 'answered',
        value: 'yes',
        choiceId: undefined,
      }),
    ).toEqual({ type: 'permission', decision: 'cancelled' });
  });

  it('提问面板上答了一个审批的裁决：同样按取消处置', () => {
    expect(replyPayloadOf(INPUT, { kind: 'approval', choice: 'allow' })).toEqual({
      type: 'input',
      outcome: 'cancelled',
    });
  });

  it('提问答复带上正文与选项 id；取消时什么都不带', () => {
    expect(
      replyPayloadOf(INPUT, { kind: 'input', outcome: 'answered', value: '左', choiceId: 'left' }),
    ).toEqual({ type: 'input', outcome: 'answered', value: '左', choiceId: 'left' });
    expect(
      replyPayloadOf(INPUT, { kind: 'input', outcome: 'cancelled', value: '左', choiceId: 'left' }),
    ).toEqual({ type: 'input', outcome: 'cancelled' });
    expect(
      replyPayloadOf(INPUT, {
        kind: 'input',
        outcome: 'answered',
        value: '左、右',
        choiceId: undefined,
        choiceIds: ['left', 'right'],
      }),
    ).toEqual({
      type: 'input',
      outcome: 'answered',
      value: '左、右',
      choiceIds: ['left', 'right'],
    });
  });
});

describe('没有应答通道时', () => {
  it('审批与提问各有各的「不可用」，且都不是「拒绝」', () => {
    expect([unavailableReplyOf(APPROVAL), unavailableReplyOf(INPUT)]).toEqual([
      { type: 'permission', decision: 'unavailable' },
      { type: 'input', outcome: 'unavailable' },
    ]);
  });

  it('「不可用」与「拒绝」在协议层就是两个值，谁也换不成谁', () => {
    expect(unavailableReplyOf(APPROVAL)).not.toEqual(
      replyPayloadOf(APPROVAL, { kind: 'approval', choice: 'reject' }),
    );
  });
});

describe('应答载荷 → 呈现结局', () => {
  it('四个裁决一一对应，没有任何一对被合并', () => {
    const payloads: readonly ReplyPayload[] = [
      { type: 'permission', decision: 'allowed-once' },
      { type: 'permission', decision: 'rejected' },
      { type: 'permission', decision: 'cancelled' },
      { type: 'permission', decision: 'unavailable' },
    ];
    const outcomes = payloads.map(promptOutcomeOf);

    expect(outcomes).toEqual(['allowed', 'rejected', 'cancelled', 'unavailable']);
    expect(new Set(outcomes).size).toBe(payloads.length);
  });

  it('提问的三种结局同样各归各位', () => {
    expect(
      (['answered', 'cancelled', 'unavailable'] as const).map((outcome) =>
        promptOutcomeOf({ type: 'input', outcome }),
      ),
    ).toEqual(['answered', 'cancelled', 'unavailable']);
  });

  it('对端给了本端不认识的裁决时倒向取消，而不是倒向允许', () => {
    const future = { type: 'permission', decision: 'allowed-forever' } as unknown as ReplyPayload;

    expect(promptOutcomeOf(future)).toBe('cancelled');
  });

  it('结局词汇表被全部用到——留一个没人产出的结局等于留一段死代码', () => {
    const produced = new Set([
      ...(['allowed-once', 'rejected', 'cancelled', 'unavailable'] as const).map((decision) =>
        promptOutcomeOf({ type: 'permission', decision }),
      ),
      promptOutcomeOf({ type: 'input', outcome: 'answered' }),
    ]);

    expect([...produced].sort()).toEqual([...PROMPT_OUTCOMES].sort());
  });

  it('可回看的正文只有提问才有：审批答的是裁决，没有正文', () => {
    expect(replyDetailOf({ type: 'permission', decision: 'rejected' })).toBeUndefined();
    expect(replyDetailOf({ type: 'input', outcome: 'answered', value: '左' })).toBe('左');
    expect(replyDetailOf({ type: 'input', outcome: 'answered', choiceId: 'left' })).toBe('left');
  });
});
