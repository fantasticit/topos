import { useMemo } from 'react';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { createSecurityPort } from '@/features/security/data/index.js';
import { createMemoryPort } from '@/features/memory/data/index.js';

export function useSettingsPorts(bridge: HostBridge | undefined, workspaceId: string) {
  return useMemo(
    () => ({
      security: bridge === undefined ? undefined : createSecurityPort(bridge, workspaceId),
      memory: createMemoryPort(bridge, workspaceId),
    }),
    [bridge, workspaceId],
  );
}
