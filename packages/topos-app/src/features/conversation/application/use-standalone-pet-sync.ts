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
  readonly setVisible: (visible: boolean) => Promise<boolean>;
  readonly writeSnapshot: (snapshot: StandalonePetSyncSnapshot) => void;
}

export interface StandalonePetSyncSnapshot {
  readonly visible: boolean;
  readonly selectedPetId: string;
  readonly petScale: number;
  readonly phase: UiSession['phase'] | undefined;
  readonly pet?: AnimatedDesktopPet | undefined;
}

export function useStandalonePetSync(
  visible: boolean,
  selectedPetId: string,
  petScale: number,
  pets: readonly InstalledDesktopPet[],
  phase?: UiSession['phase'],
  port?: StandalonePetSyncPort,
): void {
  const channel = useRef<BroadcastChannel | null>(null);
  const selectedPet = desktopPetById(selectedPetId, pets);
  const pet =
    selectedPet !== undefined && isInstalledDesktopPet(selectedPet) ? selectedPet : undefined;

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') {
      return undefined;
    }
    if (port === undefined) {
      return undefined;
    }
    channel.current = new BroadcastChannel(port.channelName);
    return () => {
      channel.current?.close();
      channel.current = null;
    };
  }, [port]);

  useEffect(() => {
    if (port === undefined) {
      return;
    }
    const snapshot: StandalonePetSyncSnapshot = {
      visible,
      selectedPetId,
      petScale,
      phase,
      ...(pet === undefined ? {} : { pet }),
    };
    try {
      port.writeSnapshot(snapshot);
    } catch {
      // 无存储权限时仍用 BroadcastChannel 完成这一轮实时同步。
    }
    channel.current?.postMessage(snapshot);
  }, [pet, petScale, phase, port, selectedPetId, visible]);

  useEffect(() => {
    if (port !== undefined) {
      void port.setVisible(visible);
    }
  }, [port, visible]);
}
