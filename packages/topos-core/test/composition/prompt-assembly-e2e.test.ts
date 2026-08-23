import { afterEach, describe, expect, it } from 'vitest';

import { beginRun, createAgent, promptFlagsOf, BUILTIN_PROMPTS_DIR } from '@/composition';
import { assemblePrompt, loadPromptSections } from '@/prompt';
import { createNodePromptFileSystem } from '@/node/prompt-fs';

import { textStep, userInput } from '../loop/support';
import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/*
 * 清单变量与 `workspaceRoot` 同一个先例：全量装配确实需要它们，给个假值即可。
 *
 * **团队那三个变量不在这里了**：它们随团队外置到了 `@topos/plugin-team`，
 * 由那个包经 `promptContext.vars` 递。core 的闭集里已经没有那三个名字。
 */
const VARS = {
  workspaceRoot: '/tmp/ws',
  runtimeInventory: '- node：/usr/bin/node',
  today: '2026-08-22',
  expertCatalog: '- 某专家',
};

describe('组合根接线：按能力装配系统提示词', () => {
  it('createAgent 走两条线装配；指纹未变则 system.prompt 不追加', async () => {
    fixture = await makeAgentFixture({
      attempts: [textStep('好'), textStep('也好')],
    });
    const base = {} as const;

    await fixture.agent(base).start({ input: userInput('一') });
    const run2 = beginRun(fixture.session, { runId: 'r2' });
    await createAgent(run2, {
      modelName: 'topos-test-model',
      deploymentMode: 'workspace-write',
      requiredEnforcement: 'full',
      retry: { baseDelayMs: 0, sleep: async () => {} },
      ...base,
    }).start({ input: userInput('二') });

    const prompts = (await fixture.records()).filter((event) => event.type === 'system.prompt');
    expect(prompts).toHaveLength(1);
  });

  it('装了技能、没装产物时，前一节在后一节一个字都没有', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    await fixture.agent({}).start({ input: userInput('做') });
    const prompt = (await fixture.records()).find((event) => event.type === 'system.prompt');

    expect(prompt?.type).toBe('system.prompt');
    if (prompt === undefined || prompt.type !== 'system.prompt') {
      throw new Error('应当记下系统提示词');
    }
    // 技能节的指纹（'按名加载'）已随 `@topos/plugin-skill` 走；这条用例守的是
    // 「系统提示词整份落进了会话日志」，不是「某一节在不在」。
    /*
     * 判据是 `artifact_publish` 而不是 `out/`：目录约定住在**恒启用**的工作区节里，
     * 拿 `out/` 当产物节的指纹会永远为真。不是放宽断言，是挪到有区分力的那一层。
     */
    expect(prompt.text).not.toContain('artifact_publish');
  });

  it('核心那几节逐节有内容，且顺序就是安全约束节在最后一节之前的那一份', async () => {
    const sections = await loadPromptSections(createNodePromptFileSystem(), BUILTIN_PROMPTS_DIR);
    /*
     * **core 自己的标志闭集现在是空的。**
     *
     * 能力块的标志一个不剩地跟着各自的包走了——上下文、记忆、工作项、审批、
     * 子代理、团队、产物，最后是技能（`skills` 随 `@topos/plugin-skill`）。
     * 它们由组合根经 `promptContext.flags` 递进来；留在 `promptFlagsOf` 里的话，
     * 核心那份恒假值会**压掉**插件递进来的真值（`prompt-flags.ts` 的文件头写了这条）。
     *
     * 于是 `promptFlagsOf({ tools: [] })` 与 `promptFlagsOf({})` 返回的是同一份
     * 空表——**「全开比全关长」那条断言因此失去了对象**（实测两侧都是 1804 字符）。
     * 它已经删掉，**没有改成 `>=`**：那样它从恒假变恒真，比恒假更糟——恒假至少会红
     * 给人看，恒真会让人以为"按标志增删"这件事还有网守着。那件事现在由各插件包
     * 自己的 `prompts.test.ts` 守（每一条都真的开一次、关一次）。
     */
    const assembled = assemblePrompt(sections, { flags: promptFlagsOf({ tools: [] }), vars: VARS });

    const rows = sections
      .map((section) => ({
        id: section.id,
        order: section.order,
        chars: section.render(VARS).trim().length,
      }))
      .sort((left, right) => left.order - right.order);

    expect(assembled.telemetry['topos.prompt.chars']).toBeGreaterThan(200);
    expect(rows.every((row) => row.chars > 0)).toBe(true);
    expect(rows.map((row) => row.id)).toEqual([
      'identity',
      'loop',
      'tools',
      'errors',
      'workspace',
      'safety',
      'mode',
      /*
       * **`mode` 是 core 唯一一节自己的能力节**（`41-mode.md`，`when: readOnly`）。
       * 它排在 `safety` 之后、插件区间（下界 50）之前：这一节讲的是"本次运行的边界
       * 具体是什么"，是 `40-safety` 那句「只在授权范围内读写」的具体化，
       * 因此必须跟在它后面、又必须排在任何能力块的指令之前。
       *
       * **本用例枚举的是 `loadPromptSections` 读到的全部节**（不经 flags 过滤），
       * 所以它在这里出现与"只读时才装配"不矛盾——按标志过滤那一条在
       * `test/composition/read-only-prompt.test.ts`。
       *
       * 除它之外 **core 自己一节能力节都不剩**。
       *
       * 工作项(50) / 审批(51) / 记忆(52) / 技能(56) / 流程(60) / 产物(62) /
       * 团队管理面(64) / 子代理(66) / 团队(68) / 上下文(70) 全部跟着各自的实现搬进了
       * 插件包，且都落在 [50, 89] 这个插件区间里——也就是**安全约束节之后**
       * （order 重排的净效果，映射表见
       * `openspec/changes/topos-pluggable-core/tasks.md`）。它们彼此的相对次序一个字
       * 没动，那由各插件包自己的 `prompts.test.ts` 守（判据同样是"排在 `safety` 之后"）。
       */
      'language',
    ]);
  });
});
