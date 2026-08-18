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
  /**
   * **这条用例功成身退了**——不是坏了，是它守的那件事已经在 P8 兑现。
   *
   * 它原本守的是「日志里给记忆注入留了位，但本 change 还没有任何地方生产它」。
   * `topos-memory-plugins` 落地之后 `memory/inject.ts` 就是那个生产者，
   * 「没有生产者」这句话从此为假，再断言它等于要求把已经做完的事撤掉。
   *
   * 但**留位的那份纪律仍然值得守**，所以这里把它换成仍然为真、且仍然会红的那条：
   * **生产者只有一个**。散落多处的话，「模型可见即已记录」所要求的那段包裹文本
   * 就会有好几份写法，而投影必须逐字重建它——多一处就多一次悄悄的分叉。
   */
  it('记忆注入只有一个生产者：包裹文本的写法不许分叉', async () => {
    const reserved = ['memory.injected'];
    // 词汇确实留着——留位是 P1 的决定。
    expect(reserved.every((type) => MODEL_VISIBLE_EVENT_TYPES.includes(type as never))).toBe(true);

    const producers: string[] = [];
    for (const file of await listSourceFiles(srcRoot)) {
      const relative = path.relative(srcRoot, file).replaceAll('\\', '/');
      if (VOCABULARY_HOME.includes(relative)) {
        continue;
      }
      const source = await readFile(file, 'utf8');
      if (reserved.some((type) => source.includes(type))) {
        producers.push(relative);
      }
    }

    // 逐项列举，不是放松：多出来第二个生产者照样红。
    expect(producers).toEqual(['memory/inject.ts']);
  });

  it('默认工具表不含子代理类入口：多一个执行面就要多一整套语义', () => {
    const subagentish = ['Task', 'Agent', 'Subagent', 'SubAgent', 'Delegate', 'Spawn'];

    expect(DEFAULT_TOOL_NAMES.filter((name) => subagentish.includes(name))).toEqual([]);
  });

  /**
   * 记忆与插件于 P8 落地，这条跳闸随之走到头：五件事全部实现之后，「公开面上不许有」
   * 已经无从断言。**处置方式仍是逐项列举而不是删掉正则**——名单一旦写死，
   * 下一个没报备的机器照样红，而放松正则会连带放行它。
   *
   * 逐项列举的权威名单在 `test/loop/scope.test.ts`（连类型带常量一起扫）；
   * 这里只扫**函数**，因此是那份名单的一个子集，两处必须对得上。
   */
  const MEMORY_PLUGIN_MACHINERY = [
    'MemoryError',
    'PluginError',
    'attachMemoryInjection',
    'auditPluginManifest',
    // 插件工具面（本轮）：清单里声明的工具 → 模型工具表，调用走"一次一进程"。
    'callPluginTool',
    'createMemoryStore',
    'createMemoryStoreFor',
    'createPluginHost',
    'createPluginTools',
    'memoryInjectionHeader',
    'memoryLineOf',
    'orphanPluginsOf',
    'parsePluginManifest',
    'pluginEntryArgv',
    'pluginPolicyOf',
    'renderMemoryInjection',
    'searchMemory',
    'shouldActivatePlugin',
    'tokenizeMemoryText',
    'visibleMemoryLines',
  ];

  it('包的公开面上的记忆 / 插件机器逐项报备过', () => {
    const machinery = Object.entries(runtimeEntry)
      .filter(([, value]) => typeof value === 'function')
      .map(([name]) => name)
      .filter((name) => /memory|plugin/i.test(name));

    expect([...machinery].sort()).toEqual([...MEMORY_PLUGIN_MACHINERY].sort());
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
