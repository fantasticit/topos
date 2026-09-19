import { describe, expect, it } from 'vitest';

import {
  LOCAL_AGENT_PROVIDERS,
  parseAgentProfile,
  serializeAgentProfile,
} from '@/agent-profile.js';

describe('Agent 档案', () => {
  it('往返保留角色说明与本机运行方式', () => {
    const profile = parseAgentProfile(
      JSON.stringify({
        id: 'claude-developer',
        displayName: 'Claude 开发',
        description: '负责实现与测试',
        instructions: '先运行测试，再修改实现。',
        expert: 'developer',
        tools: ['Read', 'Bash'],
        runtime: {
          kind: 'local-cli',
          provider: 'claude',
          command: '/opt/bin/claude',
          version: '2.1.0',
        },
      }),
      'claude-developer',
    );

    expect(parseAgentProfile(serializeAgentProfile(profile), profile.id)).toEqual(profile);
  });

  it('远程凭据只接受环境变量引用', () => {
    expect(() =>
      parseAgentProfile(
        JSON.stringify({
          id: 'remote-reviewer',
          displayName: '远程评审',
          description: '检查改动',
          instructions: '报告阻断问题。',
          expert: 'reviewer',
          tools: [],
          runtime: {
            kind: 'a2a',
            agentCardUrl: 'https://127.0.0.1/.well-known/agent-card.json',
            token: 'secret',
          },
        }),
        'remote-reviewer',
      ),
    ).toThrow(/环境变量/);
  });
});

describe('运行时覆盖项', () => {
  const base = {
    id: 'reviewer',
    displayName: '评审',
    description: '复核改动',
    instructions: '只报阻断问题。',
    expert: 'reviewer',
    tools: [],
    writable: false,
  };
  const local = { kind: 'local-cli', provider: 'codex', command: '/opt/bin/codex' };

  it('模型与思考等级往返保留', () => {
    const profile = parseAgentProfile(
      JSON.stringify({ ...base, model: 'gpt-5-codex', effort: 'high', runtime: local }),
      'reviewer',
    );

    expect(profile).toMatchObject({ model: 'gpt-5-codex', effort: 'high' });
    expect(parseAgentProfile(serializeAgentProfile(profile), profile.id)).toEqual(profile);
  });

  /*
   * **留空就是不写这个键**，不是写一个空串。下游据它决定"要不要给命令行传这个参数"
   * （`agent-delegate.ts`），而一个空串会被传成 `--model ""`，命令行当场报错。
   */
  it('没有覆盖项时不写这两个键', () => {
    const profile = parseAgentProfile(JSON.stringify({ ...base, runtime: local }), 'reviewer');

    expect(Object.hasOwn(profile, 'model')).toBe(false);
    expect(Object.hasOwn(profile, 'effort')).toBe(false);
  });

  /*
   * **不认识的思考等级一律拒收**。收下它的后果是一个保存得进去、命令行却静默忽略
   * 或直接报错的值——而用户以为自己设好了。
   */
  it('不认识的思考等级拒收', () => {
    expect(() =>
      parseAgentProfile(JSON.stringify({ ...base, effort: '再想想', runtime: local }), 'reviewer'),
    ).toThrow(/思考等级/);
  });

  /*
   * **内置运行时不带覆盖项**：它与主对话共用同一份模型配置，档案上写一个模型名
   * 没有任何一处会读它——那是一个看起来生效、其实无人消费的字段。
   */
  it('内置运行时不接受覆盖项', () => {
    expect(() =>
      parseAgentProfile(
        JSON.stringify({ ...base, model: 'opus', runtime: { kind: 'topos' } }),
        'reviewer',
      ),
    ).toThrow(/内置运行时/);
  });
});

describe('工作目录', () => {
  const base = {
    id: 'coder',
    displayName: '编码',
    description: '实现功能',
    instructions: '写完自测。',
    expert: 'coder',
    tools: [],
    writable: true,
  };
  const local = { kind: 'local-cli', provider: 'claude', command: '/opt/bin/claude' };

  it('绝对路径往返保留', () => {
    const profile = parseAgentProfile(
      JSON.stringify({ ...base, workdir: '/srv/code/project', runtime: local }),
      'coder',
    );

    expect(profile).toMatchObject({ workdir: '/srv/code/project' });
    expect(parseAgentProfile(serializeAgentProfile(profile), profile.id)).toEqual(profile);
  });

  it('没填时不写这个键', () => {
    const profile = parseAgentProfile(JSON.stringify({ ...base, runtime: local }), 'coder');

    expect(Object.hasOwn(profile, 'workdir')).toBe(false);
  });

  /*
   * 相对路径的基准是**子进程起在哪儿**，而那正是这一格要定的事——它自己不能是相对的。
   * 收下一个相对路径的后果是"同一份档案在两台机器上指向两个地方"。
   */
  it('相对路径拒收', () => {
    expect(() =>
      parseAgentProfile(JSON.stringify({ ...base, workdir: '../code', runtime: local }), 'coder'),
    ).toThrow(/绝对路径/);
  });

  /*
   * **内置运行时不接受这一格**：它走 Topos 自己的沙箱，而沙箱今天只有工作区根一个可读根。
   * 收下它等于让配置说一件不会发生的事。
   */
  it('内置运行时拒收工作目录', () => {
    expect(() =>
      parseAgentProfile(
        JSON.stringify({ ...base, workdir: '/srv/code', runtime: { kind: 'topos' } }),
        'coder',
      ),
    ).toThrow(/内置运行时/);
  });
});

describe('本机执行档位', () => {
  const base = {
    id: 'ops',
    displayName: '运维',
    description: '起服务、跑容器',
    instructions: '照做。',
    expert: 'ops',
    tools: [],
    writable: true,
  };
  const local = { kind: 'local-cli', provider: 'claude', command: '/opt/bin/claude' };

  it('往返保留', () => {
    const profile = parseAgentProfile(
      JSON.stringify({ ...base, access: 'unrestricted', runtime: local }),
      'ops',
    );

    expect(profile).toMatchObject({ access: 'unrestricted' });
    expect(parseAgentProfile(serializeAgentProfile(profile), profile.id)).toEqual(profile);
  });

  it('没写时不写这个键——缺省一档不变', () => {
    const profile = parseAgentProfile(JSON.stringify({ ...base, runtime: local }), 'ops');

    expect(Object.hasOwn(profile, 'access')).toBe(false);
  });

  /*
   * 闭集。收下一个认不出的值，得到的是一个保存得进去、派活时无人认识的档位——
   * 而用户以为自己设好了。
   */
  it('认不出的档位拒收', () => {
    expect(() =>
      parseAgentProfile(JSON.stringify({ ...base, access: '随便', runtime: local }), 'ops'),
    ).toThrow(/执行档位/);
  });

  /*
   * **内置运行时拒收**：它跑在 Topos 自己的沙箱里，边界由沙箱模式与审批规则决定，
   * 档案上这一格没有任何消费者——与模型、思考等级、工作目录同一条。
   */
  it('内置运行时拒收', () => {
    expect(() =>
      parseAgentProfile(
        JSON.stringify({ ...base, access: 'unrestricted', runtime: { kind: 'topos' } }),
        'ops',
      ),
    ).toThrow(/内置运行时/);
  });
});

describe('额外可访问目录', () => {
  const base = {
    id: 'coder',
    displayName: '编码',
    description: '实现功能',
    instructions: '写完自测。',
    expert: 'coder',
    tools: [],
    writable: true,
  };
  const local = { kind: 'local-cli', provider: 'claude', command: '/opt/bin/claude' };

  it('多个绝对路径往返保留', () => {
    const profile = parseAgentProfile(
      JSON.stringify({ ...base, extraDirs: ['/srv/assets', '/srv/docs'], runtime: local }),
      'coder',
    );

    expect(profile).toMatchObject({ extraDirs: ['/srv/assets', '/srv/docs'] });
    expect(parseAgentProfile(serializeAgentProfile(profile), profile.id)).toEqual(profile);
  });

  it('一个都没有时不写这个键', () => {
    const profile = parseAgentProfile(
      JSON.stringify({ ...base, extraDirs: [], runtime: local }),
      'coder',
    );

    expect(Object.hasOwn(profile, 'extraDirs')).toBe(false);
  });

  it('相对路径拒收', () => {
    expect(() =>
      parseAgentProfile(
        JSON.stringify({ ...base, extraDirs: ['../assets'], runtime: local }),
        'coder',
      ),
    ).toThrow(/绝对路径/);
  });

  it('内置运行时拒收', () => {
    expect(() =>
      parseAgentProfile(
        JSON.stringify({ ...base, extraDirs: ['/srv/assets'], runtime: { kind: 'topos' } }),
        'coder',
      ),
    ).toThrow(/内置运行时/);
  });
});

/**
 * **支持哪几家由 `LOCAL_AGENT_PROVIDERS` 一处说了算。**
 *
 * 档案解析按它拒收：一个手改出来的档案写了别的名字，必须在存进来那一刻就被挡住，
 * 而不是等派活时才在执行体里炸——那时用户已经建好团队、写好工作项了。
 */
describe('本机 Agent 的第三家', () => {
  it('Gemini CLI 的档案解析得出来', () => {
    const profile = parseAgentProfile(
      JSON.stringify({
        id: 'local-gemini',
        displayName: 'Gemini CLI',
        description: '本机 Gemini',
        instructions: '按工作项执行',
        expert: 'local-gemini',
        tools: [],
        writable: true,
        runtime: { kind: 'local-cli', provider: 'gemini', command: '/opt/bin/gemini' },
      }),
      'local-gemini',
    );

    expect(profile.runtime).toEqual({
      kind: 'local-cli',
      provider: 'gemini',
      command: '/opt/bin/gemini',
    });
  });

  it('不在表上的那些照旧当场拒收', () => {
    expect(() =>
      parseAgentProfile(
        JSON.stringify({
          id: 'x',
          displayName: 'x',
          description: 'x',
          instructions: 'x',
          expert: 'x',
          tools: [],
          writable: true,
          runtime: { kind: 'local-cli', provider: 'copilot', command: '/opt/bin/copilot' },
        }),
        'x',
      ),
    ).toThrow(/copilot/);
  });
});

/**
 * **词表与「Agent 运行时」那一档逐字相同**（`topos-agent-runtime` D1 / D2）。
 *
 * 从前这里写的是 `claude-code`（产品名），而执行的那一侧（`@topos/plugin-external-agent`）
 * 写的是 `claude`（厂商名），宿主里为此养着一张映射表；`antigravity` 则只有执行那一侧有。
 * 同一个东西两个名字、且一边多一家，结果是「支持哪几家」有两个答案。
 *
 * **不跨包 import 去对表**：那会把 `team → external-agent` 这条横向依赖引进来，而
 * CLAUDE.md 只认三条，它不在其中。这里钉死字面量，两边一起改才过得去。
 */
describe('本机运行时词表', () => {
  it('四家，与外部 Agent 那一侧同名', () => {
    expect([...LOCAL_AGENT_PROVIDERS]).toEqual(['claude', 'codex', 'gemini', 'antigravity']);
  });

  it.each(['claude', 'codex', 'gemini', 'antigravity'])('%s 的档案解析得出来', (provider) => {
    const profile = parseAgentProfile(
      JSON.stringify({
        id: 'runner',
        displayName: '执行者',
        description: '按工作项执行',
        instructions: '按工作项执行',
        expert: 'runner',
        tools: [],
        writable: true,
        runtime: { kind: 'local-cli', provider, command: `/opt/bin/${provider}` },
      }),
      'runner',
    );

    expect(profile.runtime).toEqual({
      kind: 'local-cli',
      provider,
      command: `/opt/bin/${provider}`,
    });
  });

  it('旧名 claude-code 不再受支持，且不悄悄迁移', () => {
    expect(() =>
      parseAgentProfile(
        JSON.stringify({
          id: 'runner',
          displayName: '执行者',
          description: '按工作项执行',
          instructions: '按工作项执行',
          expert: 'runner',
          tools: [],
          writable: true,
          runtime: { kind: 'local-cli', provider: 'claude-code', command: '/opt/bin/claude' },
        }),
        'runner',
      ),
    ).toThrow(/claude-code/);
  });
});
