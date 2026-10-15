/**
 * Agent 档案读档时的**逐格拒收**：一份写坏的档案当场报错，而不是收下一个跑起来才露馅的设置。
 *
 * 每条反例都只改一格（在一份能读通的基线上），基线本身先断言读得通——否则"全部报错"
 * 可能只是基线写坏了。
 */
import { describe, expect, it } from 'vitest';

import { parseAgentProfile } from '@/agent-profile.js';

const LOCAL = {
  id: 'dev',
  displayName: '开发',
  description: '负责实现',
  instructions: '先测试后实现。',
  expert: 'dev',
  tools: ['Read'],
  runtime: { kind: 'local-cli', provider: 'codex', command: '/opt/bin/codex' },
};

const REMOTE = {
  ...LOCAL,
  runtime: { kind: 'a2a', agentCardUrl: 'https://127.0.0.1/card.json' },
};

function parse(value: unknown, id = 'dev') {
  return parseAgentProfile(typeof value === 'string' ? value : JSON.stringify(value), id);
}

describe('读档拒收', () => {
  it('基线读得通', () => {
    expect(parse(LOCAL)).toMatchObject({ id: 'dev', writable: false });
    expect(parse(REMOTE).runtime).toEqual(REMOTE.runtime);
    expect(
      parse({
        ...REMOTE,
        runtime: { kind: 'a2a', agentCardUrl: 'http://localhost:8080/card.json' },
      }).runtime,
    ).toMatchObject({ kind: 'a2a' });
  });

  it.each<[string, unknown, string?]>([
    ['不是 JSON', '{ broken'],
    ['不是对象', [LOCAL]],
    ['标识与文件名不一致', LOCAL, 'other'],
    ['专家名带路径分隔符', { ...LOCAL, expert: '../dev' }],
    ['工具表不是字符串数组', { ...LOCAL, tools: ['Read', ''] }],
    ['writable 不是布尔值', { ...LOCAL, writable: 'yes' }],
    ['运行方式不是对象', { ...LOCAL, runtime: 'local-cli' }],
    ['运行方式不认识', { ...LOCAL, runtime: { kind: 'docker' } }],
    ['本机命令缺失', { ...LOCAL, runtime: { kind: 'local-cli', provider: 'codex' } }],
    ['本机版本是空串', { ...LOCAL, runtime: { ...LOCAL.runtime, version: ' ' } }],
    ['Codex 不支持的思考等级', { ...LOCAL, effort: 'max' }],
    ['远程地址不是 URL', { ...REMOTE, runtime: { kind: 'a2a', agentCardUrl: 'not a url' } }],
    [
      '远程地址不是 HTTPS 且不在本机',
      { ...REMOTE, runtime: { kind: 'a2a', agentCardUrl: 'http://10.0.0.1/card.json' } },
    ],
    ['远程凭据环境变量名是空串', { ...REMOTE, runtime: { ...REMOTE.runtime, bearerTokenEnv: '' } }],
    ['远程档案带工作目录', { ...REMOTE, workdir: '/opt/code' }],
  ])('%s', (_label, value, id) => {
    expect(() => parse(value, id)).toThrow();
  });
});

describe('存量档案没有 writable 时按工具表推导一次', () => {
  it.each([
    [['Read'], false],
    [['Read', 'Edit'], true],
    [['apply_patch'], true],
  ])('%j → %s', (tools, writable) => {
    expect(parse({ ...LOCAL, tools }).writable).toBe(writable);
  });

  it('显式写了的照写的算，不被工具表左右', () => {
    expect(parse({ ...LOCAL, tools: ['Edit'], writable: false }).writable).toBe(false);
  });
});
