import type { InputResponder } from '@topos/core';
import type { McpServiceRequirement } from '@topos/core/protocol';

/** 客户端只能报告已配置；是否真的可用始终由宿主重新验证。 */
export async function waitForMcpServices(
  services: readonly McpServiceRequirement[],
  options: {
    readonly probe: (service: McpServiceRequirement) => Promise<boolean>;
    readonly ask: InputResponder;
    readonly signal: AbortSignal;
  },
): Promise<void> {
  for (const service of services) {
    options.signal.throwIfAborted();
    while (!(await options.probe(service))) {
      options.signal.throwIfAborted();
      const reply = await options.ask(
        {
          type: 'input',
          prompt: `此任务需要连接「${service.name}」。请配置服务地址或启动命令，连接通过后将自动继续原任务。也可暂时跳过，先完成不依赖此服务的部分。`,
          configuration: { kind: 'mcp', service },
          choices: [
            { id: 'ready', label: '已配置，检查并继续' },
            { id: 'skip', label: '暂时跳过' },
          ],
          allowCustom: false,
        },
        { signal: options.signal },
      );
      options.signal.throwIfAborted();
      if (reply.outcome !== 'answered' || reply.choiceId !== 'ready') {
        break;
      }
    }
  }
  options.signal.throwIfAborted();
}

export function serviceToolsAvailable(
  service: McpServiceRequirement,
  names: readonly string[],
): boolean {
  return service.toolPatterns.every((pattern) =>
    names.some((name) =>
      pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern,
    ),
  );
}
