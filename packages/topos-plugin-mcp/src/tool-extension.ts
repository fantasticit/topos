import type { AgentConfig, ToolExtension, ToolFinalizer } from '@topos/core';

import type { McpRuntime, McpRuntimeDiagnostic } from './runtime.js';

/**
 * 把 MCP 工具放在其余能力贡献之后装配，届时才能看见最终已占用的工具名。
 * 同一服务器任一工具冲突时整台隔离；诊断按服务器只报告一次，避免派生运行重复刷屏。
 */
export function mcpToolExtension(
  runtime: McpRuntime,
  onDiagnostic: (diagnostic: McpRuntimeDiagnostic) => void = () => undefined,
): ToolExtension {
  return mcpToolIntegration(runtime, onDiagnostic).toolExtension;
}

export interface McpToolIntegration {
  readonly toolExtension: ToolExtension;
  readonly toolFinalizer: ToolFinalizer;
  /**
   * 把本插件并进一份运行配置：工具贡献、终裁，以及专家白名单那一侧的两项——
   *
   *  - `expertWhitelistVocabulary`：按需加载服务器各件工具的内部名。专家配置写的是它们，
   *    不声明的话白名单校验会判「声明了未注册的工具」；
   *  - `optionalExpertToolNames`：入口名。出口裁剪只按工具名裁，而白名单里写的是内部名；
   *    入口交不交、交哪几件已由 `toolExtension` 按白名单定好，这里让交出来的那件过出口。
   *
   * 随 `...base` 传给派生运行（子代理、团队成员），它们各自的白名单同样在这里生效。
   */
  configure(base: Readonly<Partial<AgentConfig>>): Readonly<Partial<AgentConfig>>;
}

/**
 * MCP 工具先在普通贡献槽发现已知冲突，再在所有 agentExtensions 合并后做最终对账。
 * 根 agent 的最终冲突隔离服务器；派生 agent 只裁自己的局部表，不关闭父运行共享连接。
 */
export function mcpToolIntegration(
  runtime: McpRuntime,
  onDiagnostic: (diagnostic: McpRuntimeDiagnostic) => void = () => undefined,
): McpToolIntegration {
  const reported = new Set<string>();
  let rootFinalized = false;
  const report = (diagnostics: readonly McpRuntimeDiagnostic[]): void => {
    for (const diagnostic of diagnostics) {
      const key = `${diagnostic.serverId}\0${diagnostic.phase}\0${diagnostic.message}`;
      if (!reported.has(key)) {
        reported.add(key);
        onDiagnostic(diagnostic);
      }
    }
  };
  const toolExtension: ToolExtension = ({ knownToolNames, expertToolNames }) => {
    /*
     * **每次运行都贡献一次，派生运行也不例外。**
     *
     * 这里曾经有一个 `contributed` 闩，一次装配之后就再也不贡献，注释写的是「派生运行
     * 继承父运行已经裁好的工具对象；再次贡献会绕过派生白名单并制造重复名称」。那句话
     * 描述的是**当时**派生运行的形状——`childAgentConfig` / `memberAgentConfig` 会把
     * 父运行装好的工具按白名单裁一遍预置进 `config.tools`，于是扩展再跑一遍就重复。
     *
     * 那个形状本身是错的（它同时还静默丢掉 `blob_read`、把父运行的身份烘焙进派生运行
     * 的工具），已经改成"派生运行自己装、白名单只在出口裁一次"。闩因此必须撤掉：
     * 留着它，派生运行手里一个 MCP 工具都没有——而这条路上没有任何东西会报错。
     *
     * 重复注册不再需要这里防：每个槽本来就只贡献一次，真的重名由
     * `assertUniqueToolNames` 当场拦下。诊断那一侧靠 `reported` 去重，不靠这个闩。
     */
    /*
     * `knownToolNames()` 给的是专家白名单可以写的名字（含各扩展声明的词表），比工具表宽。
     * 这里只拿它当「已占用」集合查冲突：多出来的名字只会让冲突判定更严，不会让一个真实
     * 重名漏过去。本插件自己的词表是按需加载服务器各件工具的内部名（`mcp__<id>__<tool>`），
     * 而按需加载的服务器在工具表里登记的是入口名（`mcp_<id>`），两者撞不上。
     *
     * 白名单交给运行时：按需加载的服务器按它交出整件、收窄后的入口或不交。
     */
    const selection = runtime.selectTools(knownToolNames(), expertToolNames());
    runtime.isolateServers(selection.isolatedServerIds, selection.diagnostics);
    report(selection.diagnostics);
    return selection.tools;
  };
  const toolFinalizer: ToolFinalizer = (tools) => {
    const selection = runtime.reconcileTools(tools);
    if (!rootFinalized) {
      rootFinalized = true;
      runtime.isolateServers(selection.isolatedServerIds, selection.diagnostics);
      report(selection.diagnostics);
    }
    return selection.tools;
  };
  const configure = (base: Readonly<Partial<AgentConfig>>): Readonly<Partial<AgentConfig>> => ({
    ...base,
    toolExtensions: [...(base.toolExtensions ?? []), toolExtension],
    toolFinalizers: [...(base.toolFinalizers ?? []), toolFinalizer],
    expertWhitelistVocabulary: [
      ...(base.expertWhitelistVocabulary ?? []),
      () => runtime.whitelistVocabulary(),
    ],
    optionalExpertToolNames: [
      ...new Set([...(base.optionalExpertToolNames ?? []), ...runtime.gatewayToolNames()]),
    ],
  });
  return Object.freeze({ toolExtension, toolFinalizer, configure });
}
