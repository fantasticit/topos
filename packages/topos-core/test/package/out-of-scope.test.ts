import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import * as runtimeEntry from '@/index';
import { DEFAULT_TOOL_NAMES } from '@/tools/index';
import { MODEL_VISIBLE_EVENT_TYPES } from '@/session/index';

/**
 * **本阶段没有实现什么**（tasks 7.4）。
 *
 * 用断言而不是口头确认，理由是这类"还没做"最容易在下一次装配里被顺手做掉一半：
 * 有人加一个 `Task` 工具、或在循环里塞一次摘要，整套审批 / 边界 / 预算 / 可观测性
 * 的语义就被复制到了一个没人审过的执行面上。那必须是一次显式的设计决定。
 *
 * 注意区分**词汇**与**机器**：P1 的会话日志早就为压缩摘要、工作项注入、记忆注入
 * 各留了一种事件类型（日志格式一旦发布就改不动，所以要提前留位）。留位是对的，
 * 但**没有任何地方生产它们**——本文件钉的正是这一点。
 *
 * **2026-08 收窄**：压缩已于 P4（`topos-context` §4/§5）落地，`src/context/compact.ts`
 * 是 `compaction.summary` 的**唯一**生产者，且它是一次显式的设计决定（带锁、带边界
 * 配对规则、带失败收场）。因此本条不再把 `compaction.summary` 算作越界词汇——
 * 收窄到剩下两种仍然没有生产者的注入事件。工作项与记忆注入落地时同样应当**收窄**
 * 这份清单，而不是删掉这条用例：它剩下的每一项都还在防着"顺手做掉一半"。
 */
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const srcRoot = path.join(packageRoot, 'src');

async function listSourceFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = await Promise.all(
    entries.map(async (entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        return listSourceFiles(full);
      }
      return entry.name.endsWith('.ts') ? [full] : [];
    }),
  );
  return files.flat();
}

/** 只留投影表所在的两个文件：事件类型的**定义**与**读取**本来就该在那里。 */
const VOCABULARY_HOME = ['session/types.ts', 'session/derive.ts'];

describe('本 change 未实现的五件事', () => {
  /** 记忆现在只通过插件扩展事件进入模型历史；旧记录不再属于模型可见输入。 */
  it('记忆直接替换后，旧注入事件不再是模型可见事件且没有生产者', async () => {
    const reserved = ['memory.injected'];
    const vocabulary = await readFile(path.join(srcRoot, 'session', 'types.ts'), 'utf8');
    const modelVisibleUnion = /export type ModelVisibleEvent =([\s\S]*?);/.exec(vocabulary)?.[1];
    expect(modelVisibleUnion).not.toContain('MemoryInjectedEvent');
    expect(reserved.some((type) => MODEL_VISIBLE_EVENT_TYPES.includes(type as never))).toBe(false);

    const producers: string[] = [];
    for (const file of await listSourceFiles(srcRoot)) {
      const relative = path.relative(srcRoot, file).replaceAll('\\', '/');
      if (VOCABULARY_HOME.includes(relative)) {
        continue;
      }
      const source = await readFile(file, 'utf8');
      /*
       * **判据是「构造了这种事件」，不是「提到过这个字符串」。**
       *
       * 后者把**读者**也算成生产者：`session/derive.ts` 早就因此被塞进上面那张豁免表，
       * 而每多一个正当的消费者（折叠、回放、投影）就要往表里再塞一行——那时这条用例
       * 守的就不再是「只有一个生产者」，而是「豁免表记全了没有」。
       *
       * 认对象字面量里的 `type: '…'` 这一形。事件类型的**声明**同样是这一形，但那只
       * 出现在 `session/types.ts`，它本来就在豁免表里。
       */
      if (reserved.some((type) => new RegExp(`type:\\s*'${type}'`).test(source))) {
        producers.push(relative);
      }
    }

    // **空表，不是放松**：往 core 里加回任何一个生产者照样红。
    expect(producers).toEqual([]);
  });

  it('默认工具表不含子代理类入口：多一个执行面就要多一整套语义', () => {
    const subagentish = ['Task', 'Agent', 'Subagent', 'SubAgent', 'Delegate', 'Spawn'];

    expect(DEFAULT_TOOL_NAMES.filter((name) => subagentish.includes(name))).toEqual([]);
  });

  /**
   * **公开面上的记忆机器：一个都不许有。**
   *
   * 这是本次外置的**验收判据**，proposal 写得很直白：「判据是 core 的公开导出面。
   * 拆完 core 的 `index.ts` 该变小；如果为了让扩展能用而变大，这次改造就是失败的」。
   * 记忆那十几个函数（`createMemoryStore` / `injectMemories` / `searchMemory` /
   * `attachMemoryInjection` …）随实现一起离开了 core，这条用例把"离开了"钉住——
   * 谁想为了省事把其中任何一个转回来，都会撞上这里。
   *
   * **插件加载与授信门禁留下**，因此仍走逐项报备：装载插件是运行时本身的能力，
   * 不是一块可外置的业务。名单一旦写死，下一个没报备的机器照样红，
   * 而放松正则会连带放行它。
   *
   * 逐项列举的权威名单在 `test/loop/scope.test.ts`（连类型带常量一起扫）；
   * 这里只扫**函数**，因此是那份名单的一个子集，两处必须对得上。
   */
  /*
   * **这份名单缩过一次**：沙箱插件那一路（`parsePluginManifest` / `auditPluginManifest` /
   * `pluginPolicyOf` / `pluginEntryArgv` / `callPluginTool` / `createPluginTools`）随
   * 「只有一种插件：内核级、与 core 同进程同信任级」的裁决整条退役。只许缩不许长。
   */
  const PLUGIN_MACHINERY = [
    'PluginError',

    /*

     * 插件的提示词标志：`plugin.` + 净化过的插件 id。

     * **必须转出，且必须只有这一份。** 两个组合根都要算它（并进 `promptContext.flags`），

     * 而插件作者要亲手把同一个字符串写进自己节的 `when:`。不转出的后果**真实发生过**：

     * 两个组合根各抄了一份影子，净化规则在同一轮里改动之后当场与真身分叉，

     * 算出来的标志与提示词节实际要求的对不上，而没有任何一处会红。

     */

    'pluginPromptFlag',
    'bootKernelPlugins',
    /*
     * 把插件贡献的专家叠进那条叠加链（工作区 > 用户级 > 包自带 > 插件）。
     * **必须转出**：叠加发生在两个组合根里，而叠加顺序与"两个插件带来同名专家算不算
     * 错"是一条裁决，不是两个宿主各自的口味。各拼一遍的后果是同一个插件在两个宿主上
     * 排位不同，而两边都不报错。它不是接缝实现（不落盘、不认识文件系统）。
     */
    'expertsWithPlugins',
    // **转出的是组合根的装配函数**，不是它内部那些工厂——
    // `createNodePluginTrustStore` / `discoverKernelPlugins` 刻意留在包内。
    // 插件 `activate` 收到的那份注册面的工厂：两个宿主共用一份形状。
    'createKernelPluginRegistry',
    'loadKernelPlugins',
    'parseKernelPluginManifest',
    'pluginTrustLedgerPath',
    'pluginTrustVerdict',
    /*
     * 「盘上有什么、哪些批过」这一问。**必须转出**：宿主要在用户点头之前把机器
     * 事实摆到界面上（桌面那一屏），而摆出这些的过程**一行插件代码都不能执行**。
     * 只有加载那一条路时，"确认在 import 之前"就没有对象——`import()` 会跑插件的
     * 顶层代码，那句话在物理上等同于"跑完了再问"。
     */
    'surveyKernelPlugins',
    /*
     * 撤销一次授信。**与上面那条同族、同理由**：转出的是这个动作，不是写账本的那个
     * 工厂。少了它，一个与运行时同权限的包装上了就再也拿不下来——而这道闸存在的
     * 全部意义就是让"能不能在我的运行时里跑"这件事由人说了算。
     */
    'revokeKernelPluginTrust',
  ];

  it('包的公开面上：插件机器逐项报备过，记忆机器一个都不剩', () => {
    const functions = Object.entries(runtimeEntry)
      .filter(([, value]) => typeof value === 'function')
      .map(([name]) => name);

    expect(functions.filter((name) => /memory/i.test(name))).toEqual([]);
    expect(functions.filter((name) => /plugin/i.test(name)).sort()).toEqual(
      [...PLUGIN_MACHINERY].sort(),
    );
  });

  it('图像插件的文件签名判定不在 core 公开面或源码树', async () => {
    expect(Object.keys(runtimeEntry)).not.toContain('imageMediaTypeOf');
    expect(Object.keys(runtimeEntry)).not.toContain('SUPPORTED_IMAGE_LABEL');

    const owners: string[] = [];
    for (const file of await listSourceFiles(srcRoot)) {
      const source = await readFile(file, 'utf8');
      if (/PNG \/ JPEG \/ GIF \/ BMP \/ WebP|function imageMediaTypeOf/.test(source)) {
        owners.push(path.relative(srcRoot, file));
      }
    }

    expect(owners).toEqual([]);
  });

  it('起一个 agent 的入口仍然只有 `createAgent`——子代理走的是它，不是第二条装配路径', () => {
    // 逐字排除而不是放松正则：放松之后 `createAgentPool` 这种名字就能混进来。
    //  - `createAgentHomeLayout` 算的是 AGENT_HOME 的目录路径，与"起一个 agent"无关；
    //  - `createSubagentRegistry` 是**账本**，它接一个注入的启动函数，自己不认识
    //    执行世界；真正起子会话的 `createChildSessionStarter` 在组合根内部，
    //    走的正是 `createAgent`——**没有第二条装配路径**，这才是本条要守的东西。
    const entries = Object.keys(runtimeEntry)
      .filter((name) => /^create.*Agent/i.test(name))
      .filter((name) => name !== 'createAgentHomeLayout' && name !== 'createSubagentRegistry');

    expect(entries).toEqual(['createAgent']);
  });

  it('没有插件加载机制：提示词目录能标注来源，但没有任何东西会去装载插件', async () => {
    const loaders: string[] = [];
    for (const file of await listSourceFiles(srcRoot)) {
      const source = await readFile(file, 'utf8');
      // 找的是"装载"这个动作，不是"插件"这个词——后者在 order 区间的说明里合法出现。
      if (/import\s*\(\s*[^)]*plugin/i.test(source) || /require\([^)]*plugin/i.test(source)) {
        loaders.push(path.relative(srcRoot, file));
      }
    }

    expect(loaders).toEqual([]);
  });
});
