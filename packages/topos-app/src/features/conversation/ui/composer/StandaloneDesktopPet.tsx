import { Bell, ChatCircleText, IconContext, Power, Waveform } from '@phosphor-icons/react';
import { Button } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  DEFAULT_DESKTOP_PET,
  type AnimatedDesktopPet,
} from '@/features/preferences/model/index.js';
import { DesktopPet } from '@/features/conversation/ui/composer/DesktopPet.js';
import { BRAND_NAME } from '@/shared/lib/brand.js';
import { standalonePetContentSize } from '@/shared/lib/desktop-pet-scale.js';
import styles from './standalone-desktop-pet.module.css';

const TOOLBAR_TIMEOUT_MS = 4_000;

export interface StandaloneDesktopPetSnapshot {
  readonly visible: boolean;
  readonly selectedPetId: string;
  readonly petScale: number;
  readonly phase: 'idle' | 'queued' | 'running' | 'needs-input' | 'error' | undefined;
  readonly pet?: AnimatedDesktopPet | undefined;
}

interface StandaloneDesktopPetProps {
  readonly initialSnapshot: StandaloneDesktopPetSnapshot;
  readonly channelName: string;
  readonly onShowMain: () => Promise<boolean>;
  readonly onWindowDrag: () => Promise<boolean>;
  readonly onClose: () => Promise<boolean>;
  readonly onRestoreVisibility: (visible: boolean) => Promise<boolean>;
  readonly onWindowResize: (scale: number) => Promise<boolean>;
}

export function StandaloneDesktopPet(props: StandaloneDesktopPetProps) {
  const { initialSnapshot, onRestoreVisibility, onWindowResize } = props;
  const [snapshot, setSnapshot] = useState(props.initialSnapshot);
  const [toolbarOpen, setToolbarOpen] = useState(false);
  const closeTimer = useRef<number | null>(null);
  const pendingSnapshot = useRef<StandaloneDesktopPetSnapshot | null>(null);
  const petAsset = useRef<AnimatedDesktopPet | undefined>(props.initialSnapshot.pet);
  const channel = useRef<BroadcastChannel | null>(null);
  const resizing = useRef(false);
  const pet = snapshot.pet?.id === snapshot.selectedPetId ? snapshot.pet : DEFAULT_DESKTOP_PET;
  const stageSize = standalonePetContentSize(snapshot.petScale);

  const scheduleToolbarClose = () => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
    }
    closeTimer.current = window.setTimeout(() => setToolbarOpen(false), TOOLBAR_TIMEOUT_MS);
  };

  const applySnapshot = useCallback(
    (next: StandaloneDesktopPetSnapshot) => {
      if (next.pet !== undefined) {
        petAsset.current = next.pet;
      } else if (petAsset.current?.id !== next.selectedPetId) {
        petAsset.current = undefined;
      }
      pendingSnapshot.current = {
        ...next,
        ...(petAsset.current === undefined ? {} : { pet: petAsset.current }),
      };
      if (resizing.current) {
        return;
      }
      resizing.current = true;
      void (async () => {
        try {
          while (pendingSnapshot.current !== null) {
            const current = pendingSnapshot.current;
            pendingSnapshot.current = null;
            const resized = await onWindowResize(current.petScale);
            if (pendingSnapshot.current !== null) {
              continue;
            }
            if (resized) {
              setSnapshot(current);
            }
            if (resized || !current.visible) {
              await onRestoreVisibility(current.visible);
            }
          }
        } finally {
          resizing.current = false;
        }
      })();
    },
    [onRestoreVisibility, onWindowResize],
  );

  useEffect(() => {
    applySnapshot(initialSnapshot);
  }, [applySnapshot, initialSnapshot]);

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') {
      return undefined;
    }
    channel.current = new BroadcastChannel(props.channelName);
    channel.current.onmessage = (event: MessageEvent<StandaloneDesktopPetSnapshot>) => {
      applySnapshot(event.data);
    };
    channel.current.postMessage({ type: 'asset-request' });
    return () => {
      channel.current?.close();
      channel.current = null;
    };
  }, [applySnapshot, props.channelName]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setToolbarOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(
    () => () => {
      if (closeTimer.current !== null) {
        window.clearTimeout(closeTimer.current);
      }
    },
    [],
  );

  return (
    <IconContext.Provider value={{ weight: 'regular', size: 20 }}>
      <main
        className={styles.surface}
        data-standalone-pet="true"
        data-toolbar-open={toolbarOpen ? 'true' : 'false'}
        onClick={(event) => {
          if (event.defaultPrevented || event.target !== event.currentTarget) {
            return;
          }
          setToolbarOpen((open) => !open);
          scheduleToolbarClose();
        }}
      >
        <div
          className={styles.petStage}
          data-standalone-pet-stage="true"
          style={{ width: stageSize, height: stageSize }}
          onClick={(event) => {
            if (event.defaultPrevented) {
              return;
            }
            setToolbarOpen((open) => !open);
            scheduleToolbarClose();
          }}
        >
          <DesktopPet
            phase={snapshot.phase}
            pet={pet}
            scale={snapshot.petScale}
            standalone
            onWindowDrag={props.onWindowDrag}
          />
        </div>
        <nav className={styles.toolbar} aria-label="桌宠快捷操作" aria-hidden={!toolbarOpen}>
          <Button
            type="text"
            aria-label={`打开${BRAND_NAME}`}
            tabIndex={toolbarOpen ? 0 : -1}
            onClick={(event) => {
              event.stopPropagation();
              void props.onShowMain();
            }}
          >
            <ChatCircleText aria-hidden />
          </Button>
          <span className={styles.divider} aria-hidden />
          <Button type="text" aria-label="语音功能尚未启用" disabled tabIndex={-1}>
            <Waveform aria-hidden />
          </Button>
          <span className={styles.divider} aria-hidden />
          <Button
            type="text"
            aria-label="查看任务提醒"
            tabIndex={toolbarOpen ? 0 : -1}
            onClick={(event) => {
              event.stopPropagation();
              void props.onShowMain();
            }}
          >
            <Bell aria-hidden />
          </Button>
          <span className={styles.divider} aria-hidden />
          <Button
            type="text"
            danger
            aria-label="关闭桌面宠物"
            title="关闭桌面宠物"
            tabIndex={toolbarOpen ? 0 : -1}
            onClick={(event) => {
              event.stopPropagation();
              channel.current?.postMessage({
                type: 'visibility-request',
                visible: false,
              });
              void props.onClose();
            }}
          >
            <Power aria-hidden />
          </Button>
        </nav>
      </main>
    </IconContext.Provider>
  );
}
