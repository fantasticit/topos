import type { ToolExtension, ToolFinalizer } from '@topos/core';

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
  let contributed = false;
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
  const toolExtension: ToolExtension = ({ knownToolNames }) => {
    // 派生运行继承父运行已经裁好的工具对象；再次贡献会绕过派生白名单并制造重复名称。
    if (contributed) {
      return [];
    }
    contributed = true;
    const selection = runtime.selectTools(knownToolNames());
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
  return Object.freeze({ toolExtension, toolFinalizer });
}
