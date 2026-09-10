/**
 * **创建 Agent 时那张运行方式表。**
 *
 * 这份模块的文件头写着「分得开正说明它们是纯函数……"列表里有没有本机 Codex"这条性质
 * 因此断言得到，不必先渲染一个表单」——而在这之前**一条用例都没有**，那句话是一句
 * 没人兑现的承诺。第三家（Gemini CLI）进来时正好把它补上：本机那几项是从扫描结果长
 * 出来的，因此"支持哪几家"这件事在界面上不需要任何新元素，加候选就够。
 */
import { describe, expect, it } from 'vitest';

import type { AgentProfile } from '@/agent-profile.js';
import {
  runtimeChoicesOf,
  runtimeHintOf,
  runtimeKeyOf,
  TOPOS_RUNTIME,
} from '@/surface/agent-runtime-choices.js';
import type { LocalAgentView } from '@/surface/model.js';

const locals: readonly LocalAgentView[] = [
  {
    provider: 'claude-code',
    command: '/opt/bin/claude',
    displayName: 'Claude Code',
    version: '2.1',
  },
  { provider: 'codex', command: '/opt/bin/codex', displayName: 'Codex', version: '0.9' },
  { provider: 'gemini', command: '/opt/bin/gemini', displayName: 'Gemini CLI', version: '0.59.0' },
];

const remote = {
  id: 'remote',
  displayName: '远程评审',
  description: 'x',
  instructions: 'x',
  expert: 'x',
  tools: [],
  writable: false,
  runtime: { kind: 'a2a', agentCardUrl: 'https://127.0.0.1/card.json' },
} as unknown as AgentProfile;

describe('运行方式表', () => {
  /*
   * **内置永远在第一位且永远在**：它不依赖任何外部条件，扫描失败或一个 CLI 都没有时，
   * 这张表也不该空到让人保存不了 Agent。
   */
  it('一个都没扫到时仍然给得出内置', () => {
    const choices = runtimeChoicesOf([], []);

    expect(choices).toHaveLength(1);
    expect(choices[0]?.runtime).toEqual(TOPOS_RUNTIME);
  });

  it('本机扫到几家就多几项，第三家不需要界面上多写一行', () => {
    const choices = runtimeChoicesOf(locals, []);

    expect(choices.map((one) => one.label)).toEqual([
      'Topos 内置运行时',
      '本机 Claude Code · 2.1',
      '本机 Codex · 0.9',
      '本机 Gemini CLI · 0.59.0',
    ]);
  });

  /*
   * 远程从既有档案里取，理由与本机不同：一个远程服务要先经「连接远程」那条流程探测并
   * 保存才存在，本仓没有第二处记着它的地址；本机则相反，装没装只有扫描说了算。
   */
  it('远程从档案里来，同一个地址只出现一次', () => {
    const choices = runtimeChoicesOf([], [remote, remote]);

    expect(choices.filter((one) => one.key.startsWith('a2a:'))).toHaveLength(1);
  });

  it('稳定键认得出同一台机器上的同一个命令', () => {
    expect(
      runtimeKeyOf({ kind: 'local-cli', provider: 'gemini', command: '/opt/bin/gemini' }),
    ).toBe('local:gemini:/opt/bin/gemini');
    expect(runtimeKeyOf(undefined)).toBe('topos');
  });
});

describe('运行方式那一行说明', () => {
  it('空态点得出三家的名字——少说一家，装了它的人会以为不支持', () => {
    const hint = runtimeHintOf(TOPOS_RUNTIME, false, 0);

    expect(hint).toContain('Claude Code');
    expect(hint).toContain('Codex');
    expect(hint).toContain('Gemini CLI');
  });

  /** **空态与加载态各说各的**，不合并成一句「暂无」。 */
  it('扫描中说的是扫描中', () => {
    expect(runtimeHintOf(TOPOS_RUNTIME, true, 0)).not.toBe(runtimeHintOf(TOPOS_RUNTIME, false, 0));
  });
});
