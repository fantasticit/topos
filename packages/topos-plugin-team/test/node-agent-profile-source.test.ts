import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createNodeAgentProfileSource } from '@/node/agent-profile-source.js';

const roots: string[] = [];

afterEach(async () => {
  const { rm } = await import('node:fs/promises');
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('工作区 Agent 档案来源', () => {
  it('原子保存后可列出和读取', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-agent-profiles-'));
    roots.push(root);
    const source = createNodeAgentProfileSource({ dir: root });

    await source.save({
      id: 'local-codex',
      displayName: 'Codex',
      description: '代码评审',
      instructions: '优先报告高风险问题。',
      expert: 'reviewer',
      tools: [],
      writable: true,
      runtime: { kind: 'local-cli', provider: 'codex', command: '/opt/bin/codex' },
    });

    expect(await source.list()).toEqual(['local-codex']);
    expect((await source.load('local-codex'))?.runtime.kind).toBe('local-cli');
  });

  it('删除档案是幂等操作', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-agent-profiles-'));
    roots.push(root);
    const source = createNodeAgentProfileSource({ dir: root });
    await source.save({
      id: 'local-codex',
      displayName: 'Codex',
      description: '代码评审',
      instructions: '优先报告高风险问题。',
      expert: 'reviewer',
      tools: [],
      writable: false,
      runtime: { kind: 'local-cli', provider: 'codex', command: '/opt/bin/codex' },
    });

    expect(await source.remove('local-codex')).toBe(true);
    expect(await source.remove('local-codex')).toBe(false);
    expect(await source.list()).toEqual([]);
  });
});

/**
 * **「目录里读得动的那些」要有一个口径，而不是每个扫目录的调用方各写一遍 `catch`。**
 *
 * 真实现场：`agents/` 下留着一份 `provider: "claude-code"` 的旧名档案（撤掉的
 * 「本机发现」当初写下的），运行时归一之后解析拒收它。仓库里扫这个目录的有四处
 * ——Agent 列表、`/` 召唤目录、删除时查专家还有没有别人用、派活时按专家找档案——
 * 漏掉任何一处，用户就在那一处撞上一句内部解析话术。
 *
 * **`load` 不跟着放宽**：它是点名读一份，删除与编辑走的都是它。让它对读不坏的文件
 * 返回 `null`，那份坏档案会变成**删不掉**的——「找不到」和「读不动」在那一侧是
 * 两件事。所以宽的是扫目录这一条，窄的那条一个字不动。
 */
describe('只列读得动的那些', () => {
  it('坏档案不进表，同目录其余的照常列出来', async () => {
    const { writeFile } = await import('node:fs/promises');
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-agent-profiles-'));
    roots.push(root);
    const source = createNodeAgentProfileSource({ dir: root });
    await source.save({
      id: 'still-good',
      displayName: '还读得动的那一份',
      description: '正常档案',
      instructions: '照常执行。',
      expert: 'still-good',
      tools: [],
      writable: false,
      runtime: { kind: 'topos' },
    });
    await writeFile(
      path.join(root, 'local-claude-code.json'),
      JSON.stringify({
        id: 'local-claude-code',
        displayName: 'Claude Code',
        description: '旧名档案',
        instructions: '照常执行。',
        expert: 'local-claude-code',
        tools: [],
        runtime: { kind: 'local-cli', provider: 'claude-code', command: '/opt/bin/claude' },
      }),
    );

    expect((await source.listProfiles()).map((one) => one.id)).toEqual(['still-good']);
    // 点名读那一份仍然抛——否则它就成了删不掉的。
    await expect(source.load('local-claude-code')).rejects.toThrow(/claude-code/u);
    // 而它确实还在目录里，删得掉。
    expect(await source.list()).toContain('local-claude-code');
    expect(await source.remove('local-claude-code')).toBe(true);
  });
});

/**
 * **本机命令行运行方式下线后，旧成员档案不拖垮整个目录。**
 *
 * 下线前存下的 `local-cli` 成员带着那一侧特有的字段（模型、思考等级、工作目录、执行档位）。
 * 新建入口没了，但这些文件还在用户的 `agents/` 里：它们得照常读出来（编辑器沿用原运行方式），
 * 同目录的内置与远程成员一个都不能少。
 */
describe('含旧本机命令行成员的档案目录', () => {
  it('旧成员连同其特有字段原样读出，其余成员照常列出', async () => {
    const { writeFile } = await import('node:fs/promises');
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-agent-profiles-'));
    roots.push(root);
    const source = createNodeAgentProfileSource({ dir: root });
    const legacy = {
      id: 'legacy-codex',
      displayName: '旧本机成员',
      description: '下线前存下的档案',
      instructions: '照常执行。',
      expert: 'legacy-codex',
      tools: ['Read'],
      writable: true,
      model: 'sample-model',
      effort: 'high',
      workdir: path.join(root, 'project'),
      access: 'workspace',
      runtime: { kind: 'local-cli', provider: 'codex', command: '/opt/bin/codex' },
    };
    await writeFile(path.join(root, 'legacy-codex.json'), JSON.stringify(legacy));
    await source.save({
      id: 'builtin',
      displayName: '内置成员',
      description: '内置运行时',
      instructions: '照常执行。',
      expert: 'builtin',
      tools: [],
      writable: false,
      runtime: { kind: 'topos' },
    });
    await source.save({
      id: 'remote',
      displayName: '远程成员',
      description: '远程服务',
      instructions: '照常执行。',
      expert: 'remote',
      tools: [],
      writable: false,
      runtime: { kind: 'a2a', agentCardUrl: 'http://127.0.0.1:8080/card' },
    });

    const listed = await source.listProfiles();
    expect(listed.map((one) => [one.id, one.runtime.kind])).toEqual([
      ['builtin', 'topos'],
      ['legacy-codex', 'local-cli'],
      ['remote', 'a2a'],
    ]);
    expect(await source.load('legacy-codex')).toMatchObject({
      model: 'sample-model',
      effort: 'high',
      workdir: legacy.workdir,
      access: 'workspace',
      runtime: legacy.runtime,
    });
  });
});
