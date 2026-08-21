/**
 * **把交付面从组合根摘掉之后，运行仍然是一个明确的可用状态，而不是崩。**
 *
 * 这条守的是 `preview.seam` 那条样板给全仓定下的形状：**能力块不装的结果是降级，
 * 不是错误**。外置最容易出的事恰恰相反——插件的代码还挂在进程级注册表上
 * （`register.ts` 是 import 副作用，引了包就在），而组合根这一轮没给它配置；
 * 若那条拦截器不先问一句"我这次装了没有"，它会拿着 `undefined` 去拼路径、
 * 去建资料库，把一次本来该好好跑完的运行掀翻在轮次末。
 *
 * 四条断言各守降级的一面：**跑得完**（不是抛异常）、**工具表干净**（模型看不见
 * 一个调不通的 `artifact_*`）、**盘上什么都没落**（不静默建索引流）、
 * **没有一条产物事件上线**（宿主界面不会冒出一张空卡片）。
 *
 * 顺带钉住"降级不是靠没 import"：本文件照常 `import '@/index'`（`wiring` 那份
 * 副作用），收录器**已经在进程级表里**——只是这次运行没有它的配置。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_OUTPUT_DIRNAME } from '@/artifact';
import { artifactPromptFlags } from '@/runtime';

import { textStep, toolStep, userInput } from './support/loop';
import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
// 引它同时也为副作用：把收录器注册进进程级表，好让"没配置也不会乱来"这件事真的被测到。
import { wiring } from './support/wiring';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

describe('组合根没装交付面时的降级', () => {
  it('模型往 out/ 写了东西，运行照常跑完，工具表里一条 artifact_* 都没有', async () => {
    fixture = await makeAgentFixture({
      attempts: [
        toolStep([
          {
            callId: 'c1',
            name: 'Write',
            input: { path: `${DEFAULT_OUTPUT_DIRNAME}/report.md`, contents: '# 结论' },
          },
        ]),
        textStep('写完了。'),
      ],
    });

    // **一个字都不配**：这就是"没装本插件"的那台机器。
    const agent = fixture.agent();
    const result = await agent.start({ input: userInput('把结论写进 out/') });

    expect(result.status).toBe('ok');
    expect(agent.tools.filter((tool) => tool.name.startsWith('artifact_'))).toEqual([]);
    // 文件真写出去了——降级掉的是"它算不算交付物"，不是模型干活的能力。
    expect(
      fs.existsSync(path.join(fixture.workspaceRoot, DEFAULT_OUTPUT_DIRNAME, 'report.md')),
    ).toBe(true);
  });

  it('盘上不留资料库索引，也不发一条产物事件——界面上不会冒出空卡片', async () => {
    fixture = await makeAgentFixture({
      attempts: [
        toolStep([
          {
            callId: 'c1',
            name: 'Write',
            input: { path: `${DEFAULT_OUTPUT_DIRNAME}/a.txt`, contents: 'x' },
          },
        ]),
        textStep('好'),
      ],
    });

    await fixture.agent().start({ input: userInput('干活') });

    expect(fs.existsSync(fixture.workspace.scope.paths.library)).toBe(false);
    expect(fixture.events.filter((event) => event.type.startsWith('artifact.'))).toEqual([]);
  });

  it('提示词标志跟着一起为假——不许教模型用一个它没有的工具', () => {
    expect(artifactPromptFlags({}).artifacts).toBe(false);
  });

  /**
   * **这一条是变异检验逼出来的，而且它守的是上面三条够不着的那一半。**
   *
   * 上面三条用的是 `fixture.agent()`——一个字都不配，连 `toolExtensions` 都没接。
   * 于是 `artifactToolExtension()` 返回的那个函数**根本没被调用过**：把它里头那句
   * 「没配交付面就返回空表」整个删掉，三条照样全绿。实测过，杀不死。
   *
   * 有区分力的形态是**半装**：组合根把本包的 `toolExtensions` 接上了，却没给
   * `extensions[ARTIFACT_CONFIG_KEY]`。这不是杜撰的组合——`wiring()` 的两个键分属
   * `AgentConfig` 上不同的槽，漏其中一个正是它的文件头点名的失败模式，而漏掉的那一侧
   * **没有任何现象**。此时唯一挡着的就是那句判断：
   *
   *  - 少了它，模型手里会多出四个 `artifact_*`，而提示词标志算的是同一个配置键、
   *    因此为假——**工具在手却从没被告知过**，与"提示词教它用一个不存在的工具"是同一枚
   *    硬币的两面；
   *  - 更糟的是资料库会被**隐式建出来**：`artifactLibraryFor` 拿 `{}` 照样开一条索引流，
   *    于是一台明确没装交付面的机器，盘上悄悄多了一个目录。
   */
  it('组合根接了工具扩展却没给配置：工具表仍然干净，盘上也不留索引', async () => {
    fixture = await makeAgentFixture({
      attempts: [
        toolStep([
          {
            callId: 'c1',
            name: 'Write',
            input: { path: `${DEFAULT_OUTPUT_DIRNAME}/a.txt`, contents: 'x' },
          },
        ]),
        textStep('好'),
      ],
    });

    const agent = fixture.agent(wiring({ artifact: false }));
    const result = await agent.start({ input: userInput('干活') });

    expect(result.status).toBe('ok');
    expect(agent.tools.filter((tool) => tool.name.startsWith('artifact_'))).toEqual([]);
    expect(fs.existsSync(fixture.workspace.scope.paths.library)).toBe(false);
    expect(fixture.events.filter((event) => event.type.startsWith('artifact.'))).toEqual([]);
  });
});
