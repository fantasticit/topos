/**
 * 用例这一侧的**组合根**：把本包接进一次运行要给的那几样凑齐。
 *
 * 抽成一个函数而不是每条用例各写一遍，理由与产线那边一字不差：这几个键分属
 * `AgentConfig` 上的不同槽，漏掉任何一个的后果都**没有现象**——
 *
 *  - 漏 `extensions[ARTIFACT_CONFIG_KEY]`：四件套不装、轮次末一次也不收录，
 *    而这次运行看上去仍然"有交付面"（提示词标志是另一处算的）；
 *  - 漏 `toolExtensions`：同上，工具表里一条 `artifact_*` 都没有。
 *
 * 让每条用例各拼一遍，第一条忘记某一项的用例会**绿着**测一件没发生的事。
 */

/*
 * **引本包的入口，不是只引 `runtime.ts`**：约定输出目录的收录器由 `register.ts`
 * 以 import 副作用注册。只引 `runtime` 的话，"轮次末自动收录"的用例会红在一个与
 * 被测行为毫不相干的地方。产线那一侧的形态一样：宿主 `import '@topos/plugin-artifact'`，
 * 收录器就已经在表里。
 */
import { activateKernelPluginDefinition, createKernelPluginRegistry } from '@topos/core';
import { ARTIFACT_BUILTIN_PLUGIN } from '@/builtin-plugin';
await activateKernelPluginDefinition(createKernelPluginRegistry(), ARTIFACT_BUILTIN_PLUGIN, {
  provenance: 'builtin',
});

import { ARTIFACT_CONFIG_KEY, artifactToolExtension, type ArtifactRuntimeConfig } from '@/runtime';

export interface WiringOptions {
  /** 交付面这一份配置。给 `false` 即**整块不装**——那是缺省的部署形态。 */
  readonly artifact?: ArtifactRuntimeConfig | false | undefined;
}

export function wiring(options: WiringOptions = {}) {
  const artifact = options.artifact ?? {};
  return {
    extensions: artifact === false ? {} : { [ARTIFACT_CONFIG_KEY]: artifact },
    toolExtensions: [artifactToolExtension()],
  };
}
