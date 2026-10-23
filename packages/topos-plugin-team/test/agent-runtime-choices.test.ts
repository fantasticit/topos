/**
 * **创建 Agent 时那张运行时表。**
 *
 * 它吃的是宿主从「Agent 运行时」那一档读来的配置（`topos-agent-runtime` D3），
 * 不再是这一屏自己扫一遍本机。这件事的实质正是这几条用例钉住的：**用户在那一页填的
 * 程序路径与模型，创建 Agent 时真的生效**——从前两边各扫一次、各存一份，那一页配的
 * 东西这边一个字都用不上。
 *
 * 分得开正说明它们是纯函数：「表里有没有那个新路径」这条性质因此断言得到，
 * 不必先渲染一个表单。
 */
import { describe, expect, it } from 'vitest';
import type { AgentRuntimeOption } from '@topos/ui/surface.js';

import type { AgentProfile } from '@/agent-profile.js';
import {
  runtimeChoicesOf,
  runtimeHintOf,
  runtimeKeyOf,
  TOPOS_RUNTIME,
} from '@/surface/agent-runtime-choices.js';

const runtimes: readonly AgentRuntimeOption[] = [
  { id: 'claude', name: 'Claude Code', provider: 'claude', command: '/opt/bin/claude' },
  {
    id: 'codex',
    name: 'Codex',
    provider: 'codex',
    command: '/opt/bin/codex',
    model: 'gpt-6-astra',
  },
  { id: 'gemini', name: 'Gemini CLI', provider: 'gemini', command: '/opt/bin/gemini' },
  { id: 'agy', name: 'Antigravity CLI', provider: 'antigravity', command: 'agy' },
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

describe('运行时表', () => {
  /*
   * **内置永远在第一位且永远在**：它不依赖任何外部条件，宿主给不出那一格或一个运行时
   * 都没配时，这张表也不该空到让人保存不了 Agent。
   */
  it('宿主一格都不给时仍然给得出内置', () => {
    const choices = runtimeChoicesOf([], []);

    expect(choices).toHaveLength(1);
    expect(choices[0]?.runtime).toEqual(TOPOS_RUNTIME);
  });

  it('那一档配了几个就多几项，四家一视同仁', () => {
    const choices = runtimeChoicesOf(runtimes, []);

    expect(choices.map((one) => one.runtime)).toEqual([
      TOPOS_RUNTIME,
      { kind: 'local-cli', provider: 'claude', command: '/opt/bin/claude' },
      { kind: 'local-cli', provider: 'codex', command: '/opt/bin/codex' },
      { kind: 'local-cli', provider: 'gemini', command: '/opt/bin/gemini' },
      { kind: 'local-cli', provider: 'antigravity', command: 'agy' },
    ]);
  });

  /**
   * **这是整件事的实质。**
   *
   * 用户在「Agent 运行时」那一档把程序路径改成另一个，创建 Agent 时选到的就该是新的
   * 那个。从前这张表来自这一屏自己那次本机扫描，那一页改了什么它一概不知道。
   */
  it('那一页改了程序路径，这张表当场就是新的那个', () => {
    const before = runtimeChoicesOf(
      [{ id: 'codex', name: 'Codex', provider: 'codex', command: '/usr/local/bin/codex' }],
      [],
    );
    const after = runtimeChoicesOf(
      [{ id: 'codex', name: 'Codex', provider: 'codex', command: '/opt/homebrew/bin/codex' }],
      [],
    );

    expect(before[1]?.runtime).toEqual({
      kind: 'local-cli',
      provider: 'codex',
      command: '/usr/local/bin/codex',
    });
    expect(after[1]?.runtime).toEqual({
      kind: 'local-cli',
      provider: 'codex',
      command: '/opt/homebrew/bin/codex',
    });
  });

  /**
   * **词表的主人是这个包自己那份 `LOCAL_AGENT_PROVIDERS`。**
   *
   * 递进来那一格的 `provider` 是开放字符串：一个比界面新的宿主可以送来这里还不认识的
   * 一家。收下它的话，用户选得中、保存时才在 `parseAgentProfile` 里炸——那时他已经把
   * 整张表填完了。
   */
  it('认不出的那一家不进表，不等到保存时才炸', () => {
    const choices = runtimeChoicesOf(
      [{ id: 'x', name: 'Copilot CLI', provider: 'copilot', command: '/opt/bin/copilot' }],
      [],
    );

    expect(choices).toHaveLength(1);
  });

  /*
   * 远程仍从既有档案里取，理由与本机不同：一个远程服务要先经「接入远程」那条流程探测
   * 并保存才存在，本仓没有第二处记着它的地址。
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

  /**
   * **那一档上配的模型跟着候选一起过来。** 创建 Agent 时它是缺省值——用户在那一页
   * 已经答过一遍「这个运行时用哪个模型」，再问一遍是同一个问题问两次。
   */
  it('候选带着那一档上配的模型', () => {
    const codex = runtimeChoicesOf(runtimes, []).find((one) => one.key.includes('codex'));

    expect(codex?.model).toBe('gpt-6-astra');
  });
});

describe('运行时那一行说明', () => {
  /**
   * **一个运行时都没配时，说明必须指出去哪儿配。**
   *
   * 判据是「读完知不知道下一步该做什么」（`control/rules/user-facing-copy.md`）。
   * 只说一句「暂无」，用户读完仍然停在原地。
   */
  it('一个都没配时指向「Agent 运行时」那一档', () => {
    expect(runtimeHintOf(TOPOS_RUNTIME, 0)).toContain('Agent 运行时');
  });

  it('配过之后不再说那句', () => {
    expect(runtimeHintOf(TOPOS_RUNTIME, 3)).not.toBe(runtimeHintOf(TOPOS_RUNTIME, 0));
  });

  it('本机与远程各说各的', () => {
    const local = runtimeHintOf({ kind: 'local-cli', provider: 'codex', command: 'codex' }, 3);

    expect(local).not.toBe(
      runtimeHintOf({ kind: 'a2a', agentCardUrl: 'https://127.0.0.1/card.json' }, 3),
    );
  });
});
