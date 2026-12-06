import { useCallback, useState } from 'react';

import type { McpPort } from '@/surface/model/mcp-port.js';
import type { McpOAuthView } from '@/surface/model/mcp-types.js';

/**
 * 设置页里各服务器的授权状态：读清单时整份替换；连接测试、启用、保存配置之后单独重查
 * 那一台——授权要求是连接时才撞上的，清单读完之后才出现。
 */
export function useMcpOAuthStates(port: Pick<McpPort, 'oauth'>) {
  const [states, setStates] = useState<Readonly<Record<string, McpOAuthView>>>({});
  const set = useCallback((id: string, view: McpOAuthView) => {
    setStates((current) => ({ ...current, [id]: view }));
  }, []);
  const refresh = useCallback(
    async (id: string) => {
      if (port.oauth === undefined) {
        return;
      }
      try {
        set(id, await port.oauth('status', id));
      } catch {
        // 查不到授权状态不挡主流程：卡片保持原样，下次读清单时再对齐。
      }
    },
    [port, set],
  );
  return { states, replace: setStates, set, refresh };
}
