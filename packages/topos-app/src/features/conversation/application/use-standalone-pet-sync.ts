import { useEffect, useRef } from 'react';

import {
  desktopPetById,
  isInstalledDesktopPet,
  type AnimatedDesktopPet,
  type InstalledDesktopPet,
} from '@/features/preferences/model/index.js';
import type { UiSession } from '@/features/conversation/model/session.js';

export interface StandalonePetSyncPort {
  readonly channelName: string;
  readonly writeSnapshot: (snapshot: StandalonePetSyncSnapshot) => void;
  /**
   * 主窗口直接驱动原生窗口显隐。不能让初始为隐藏的独立 WebView 负责显示自己：
   * macOS 可能暂停隐藏 WebView 的脚本，届时广播与恢复逻辑都没有机会运行。
   */
  readonly setVisible?: ((visible: boolean) => void | Promise<unknown>) | undefined;
}

export interface StandalonePetSyncSnapshot {
  readonly visible: boolean;
  readonly selectedPetId: string;
  readonly petScale: number;
  readonly phase: UiSession['phase'] | undefined;
  readonly pet?: AnimatedDesktopPet | undefined;
}

export interface StandalonePetVisibilityRequest {
  readonly type: 'visibility-request' | 'asset-request';
  readonly visible?: boolean;
}

export function useStandalonePetSync(
  visible: boolean,
  selectedPetId: string,
  petScale: number,
  pets: readonly InstalledDesktopPet[],
  phase?: UiSession['phase'],
  port?: StandalonePetSyncPort,
  onVisibilityChange?: (visible: boolean) => void,
): void {
  const channel = useRef<BroadcastChannel | null>(null);
  const lastBroadcastPet = useRef<AnimatedDesktopPet | undefined>(undefined);
  const selectedPet = desktopPetById(selectedPetId, pets);
  const pet =
    selectedPet !== undefined && isInstalledDesktopPet(selectedPet) ? selectedPet : undefined;
  const latestSnapshot = useRef<StandalonePetSyncSnapshot>({
    visible,
    selectedPetId,
    petScale,
    phase,
    ...(pet === undefined ? {} : { pet }),
  });
  latestSnapshot.current = {
    visible,
    selectedPetId,
    petScale,
    phase,
    ...(pet === undefined ? {} : { pet }),
  };

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') {
      return undefined;
    }
    if (port === undefined) {
      return undefined;
    }
    channel.current = new BroadcastChannel(port.channelName);
    channel.current.onmessage = (event: MessageEvent<unknown>) => {
      const message = event.data as Partial<StandalonePetVisibilityRequest> | null;
      if (message?.type === 'visibility-request' && typeof message.visible === 'boolean') {
        onVisibilityChange?.(message.visible);
      } else if (message?.type === 'asset-request') {
        channel.current?.postMessage(latestSnapshot.current);
      }
    };
    return () => {
      channel.current?.close();
      channel.current = null;
    };
  }, [onVisibilityChange, port]);

  useEffect(() => {
    if (port === undefined) {
      return;
    }
    const snapshot = latestSnapshot.current;
    try {
      port.writeSnapshot(snapshot);
    } catch {
      // 无存储权限时仍用 BroadcastChannel 完成这一轮实时同步。
    }
    // 大型用户宠物只在资产对象变化时跨 WebView 克隆一次；阶段变化只发送轻量状态。
    const includePet = pet !== undefined && lastBroadcastPet.current !== pet;
    channel.current?.postMessage(includePet ? snapshot : { ...snapshot, pet: undefined });
    lastBroadcastPet.current = pet;
  }, [pet, petScale, phase, port, selectedPetId, visible]);

  useEffect(() => {
    void port?.setVisible?.(visible);
  }, [port, visible]);
}
