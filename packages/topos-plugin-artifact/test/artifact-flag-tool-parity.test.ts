/**
 * **产物那一节的装配标志，必须与本次运行工具面上真有没有 `artifact_publish` 同真同假。**
 *
 * ## 这条为什么值得单独钉一条
 *
 * `artifacts` 此前是 core 的 `PROMPT_FLAG_NAMES` 里**唯一缺省为真**的标志
 * （`prompt-flags.ts` 的 `config.artifactTools !== false`，其余全是 `x !== undefined`）。
 * 当时那个缺省是对的，理由只有一条：**产物工具本来就在 core 的缺省装配里**，
 * 而且它连宿主整体替换工具表都盖不掉——`createToolSuite` 把 `artifactTools(...)`
 * 接在 `config.tools ?? builtinTools(...)` **之后**。于是"缺省为真"与"缺省就装"逐字对应。
 *
 * ## 外置之后那条对应断了，而断掉不会有任何东西报错
 *
 * 四件套改由本包经 `toolExtensions` 递进来，`config.artifactTools` 这个字段本身消失。
 * 缺省若仍留在真上，一台**没装本插件**的机器会被发一段「产出新东西时用
 * `artifact_draft` / `artifact_publish`」的指令，而它手上根本没有那两个工具。
 *
 * 这比 `prompt-flags.ts` 文件头说的那个失败模式更坏：那边是「漏一个标志 →
 * 整节抛 `UNKNOWN_FLAG` → 装配当场失败」，**响的**；这边是**装配出一段撒谎的提示词**，
 * **不响**。模型照着去调一个不存在的工具，拿到 `unknown-tool`，然后自己去猜怎么绕。
 *
 * ## 落地与原裁决的一处**偏离**，理由写在这里
 *
 * 上一轮的裁决原文是「判据换成 `hasNamedTool(config, 'artifact_publish')`，与 `skills`
 * 同路」，前提写着「三件套改由插件经 `extraTools` 递进来」。**那个前提不成立**：
 * `artifact_publish` 要把这次运行的 `sessionId` / `runId` 填进溯源，而 `extraTools`
 * 是**入参**——组合根造它的时候 `run` 还不存在。这几个工具只能走 `toolExtensions`，
 * 而那是个**函数**，`hasNamedTool` 枚举不到它（`tools.ts` 里那句「把它变成函数就等于
 * 让那个判定当场瞎掉」说的正是这件事）。照原文写，标志会恒为假而工具在表上，
 * 本用例第一条当场红。
 *
 * 因此判据取「这次装没装本插件」——与 `artifactToolExtension` 里那道装配条件**逐字
 * 同义**，这才是那条裁决真正要的东西（缺省为假 + 两边不许分家）。本用例仍然**不预判
 * 实现走哪条**：它只钉住那个双向蕴含，中间任何一版让两边脱节都会红。
 *
 * ## 一处如实说的残余风险
 *
 * 外置把"两边分家"的可能性从**实现**里挪到了**组合根**：`extensions[ARTIFACT_CONFIG_KEY]`
 * 与 `toolExtensions: [artifactToolExtension()]` 是两个槽，只给前者仍然会装配出一段
 * 撒谎的提示词。本包挡不住它（标志算不到 `toolExtensions`，那是个函数），
 * 落地的做法是纪律：两个组合根各有一个 `pluginWiringOf`，两个槽在同一个函数体内产出。
 * 这与工作项 / 团队那几块面对的是同一件事，也是同一个答案。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { createToolSuite } from '@core/composition/index';
import type { Tool } from '@topos/core';

import { ARTIFACT_PROMPT_FLAG, artifactPromptFlags } from '@/runtime';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { wiring } from './support/wiring';

const BASE = { deploymentMode: 'workspace-write', requiredEnforcement: 'full' } as const;

/** 产物工具里对外最显眼的那一个：提示词正文点名的就是它。 */
const PUBLISH = 'artifact_publish';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/**
 * 同一份配置喂给两边：一边装工具面，一边翻译成标志。
 *
 * **必须是同一份**——分别写两份配置的话，测到的是"我抄对了没有"，
 * 而不是"这两条路径会不会分家"。
 */
function parityOf(one: AgentFixture, config: Record<string, unknown>) {
  const suite = createToolSuite(one.run, { ...BASE, ...config });
  return {
    hasTool: suite.tools.some((tool: Tool) => tool.name === PUBLISH),
    flag: artifactPromptFlags(config)[ARTIFACT_PROMPT_FLAG],
  };
}

describe('产物：提示词标志与工具面同真同假', () => {
  it('装了这个插件时两边同时为真', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    const { hasTool, flag } = parityOf(fixture, wiring());

    expect(hasTool).toBe(true);
    expect(flag).toBe(true);
  });

  /**
   * **缺省是假**。这一条是整份文件的要害：`{}` 就是"这台机器没装交付面"，
   * 而从前同样一份 `{}` 会给出 `artifacts: true`。
   */
  it('一个字都没配时两边同时为假——缺省不装，也就不许说装了', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    const { hasTool, flag } = parityOf(fixture, {});

    expect(hasTool).toBe(false);
    expect(flag).toBe(false);
  });

  /**
   * 宿主整体替换工具表**盖不掉**能力块贡献的工具：`toolExtensions` 排在
   * `config.tools ?? builtinTools(...)` 之后求值。这条不是多余的重复——
   * 它是从前"缺省为真"仍然诚实的那个理由，如今由"装了才有"接管。
   */
  it('宿主整体替换工具表时，插件贡献的工具仍在，标志因此仍为真', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    const { hasTool, flag } = parityOf(fixture, { ...wiring(), tools: [] });

    expect(hasTool).toBe(true);
    expect(flag).toBe(true);
  });
});
