import { useEffect, useRef, useState } from 'react';
import { Pause, Play, SpeakerHigh } from '@phosphor-icons/react';
import 'xgplayer/dist/index.min.css';

import { bytesFromBase64, mediaFileTypeOf } from '../model/file-preview.js';
import styles from './media-preview.module.css';

type MediaState = 'loading' | 'ready' | 'failed' | 'empty';
type AudioPlayer = {
  destroy: () => void;
  on: (event: string, handler: () => void) => void;
  play: () => Promise<void> | null;
  pause: () => void;
  currentTime: number;
  readonly duration: number;
  volume: number;
};

function clockTime(seconds: number): string {
  if (!Number.isFinite(seconds)) {
    return '0:00';
  }
  const value = Math.floor(seconds);
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
}

/** 媒体文件只在预览可见期间持有播放器和 Blob 地址。 */
export function MediaPreview(props: {
  mode: 'audio' | 'video';
  name: string;
  bytes: string;
  src?: string | undefined;
  mediaType?: string;
}) {
  const mount = useRef<HTMLDivElement>(null);
  const active = useRef<AudioPlayer | null>(null);
  const [state, setState] = useState<MediaState>(
    props.bytes === '' && !props.src ? 'empty' : 'loading',
  );
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.8);

  useEffect(() => {
    if ((props.bytes === '' && !props.src) || mount.current === null) {
      setState('empty');
      return;
    }
    let disposed = false;
    let objectUrl: string | undefined;
    let player: AudioPlayer | undefined;
    const element = mount.current;
    const fail = () => {
      if (!disposed) {
        setState('failed');
      }
    };
    element.addEventListener('error', fail, true);
    setState('loading');
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setVolume(0.8);

    void import('xgplayer')
      .then(({ default: Player }) => {
        if (disposed) {
          return;
        }
        if (props.src === undefined) {
          const bytes = bytesFromBase64(props.bytes);
          const mediaType = mediaFileTypeOf(props.mediaType ?? '', props.name);
          objectUrl = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mediaType }));
        }
        const url = props.src ?? objectUrl;
        if (url === undefined) {
          throw new Error('媒体地址不可用');
        }
        player = new Player({
          el: element,
          url,
          mediaType: props.mode,
          autoplay: false,
          volume: 0.8,
          lang: 'zh-cn',
          width: '100%',
          height: '100%',
          keyShortcut: props.mode === 'video',
          tabindex: props.mode === 'audio' ? -1 : 0,
        });
        active.current = player;
        player.on('error', fail);
        player.on('loadedmetadata', () => {
          if (!disposed) {
            setDuration(player?.duration ?? 0);
            setState('ready');
          }
        });
        player.on('timeupdate', () => setCurrentTime(player?.currentTime ?? 0));
        player.on('play', () => setPlaying(true));
        player.on('pause', () => setPlaying(false));
        player.on('ended', () => setPlaying(false));
      })
      .catch(() => {
        element.removeEventListener('error', fail, true);
        player?.destroy();
        player = undefined;
        active.current = null;
        if (objectUrl !== undefined) {
          URL.revokeObjectURL(objectUrl);
          objectUrl = undefined;
        }
        if (!disposed) {
          setState('failed');
        }
      });

    return () => {
      disposed = true;
      active.current = null;
      element.removeEventListener('error', fail, true);
      player?.destroy();
      if (objectUrl !== undefined) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [props.bytes, props.mediaType, props.mode, props.name, props.src]);

  return (
    <div
      className={styles.mediaPreview}
      data-preview-media={props.mode}
      data-preview-media-state={state}
    >
      <div
        ref={mount}
        className={styles.player}
        aria-label={props.name}
        aria-hidden={props.mode === 'audio'}
        inert={props.mode === 'audio'}
      />
      {props.mode === 'audio' && state === 'ready' ? (
        <div className={styles.audioControls}>
          <button
            type="button"
            aria-label={playing ? '暂停音频' : '播放音频'}
            onClick={() => {
              const player = active.current;
              if (playing) {
                player?.pause();
              } else {
                void player?.play()?.catch(() => {
                  if (active.current === player) {
                    setState('failed');
                  }
                });
              }
            }}
          >
            {playing ? <Pause size={18} weight="fill" /> : <Play size={18} weight="fill" />}
          </button>
          <span className={styles.time}>{clockTime(currentTime)}</span>
          <input
            aria-label="播放进度"
            type="range"
            min={0}
            max={duration || 1}
            step={0.1}
            value={currentTime}
            disabled={duration <= 0}
            onChange={(event) => {
              if (active.current !== null) {
                active.current.currentTime = Number(event.target.value);
              }
            }}
          />
          <span className={styles.time}>{clockTime(duration)}</span>
          <SpeakerHigh size={18} aria-hidden="true" />
          <input
            className={styles.volume}
            aria-label="音量"
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={volume}
            onChange={(event) => {
              const next = Number(event.target.value);
              setVolume(next);
              if (active.current !== null) {
                active.current.volume = next;
              }
            }}
          />
        </div>
      ) : null}
      {state === 'loading' ? <p className={styles.status}>正在准备预览…</p> : null}
      {state === 'empty' ? <p className={styles.status}>此文件没有可播放的内容。</p> : null}
      {state === 'failed' ? (
        <div className={styles.status}>
          <p>无法播放此媒体。当前设备可能不支持文件编码。</p>
          <p data-preview-next-step="true">请将文件下载到本地，用相应的应用打开。</p>
        </div>
      ) : null}
    </div>
  );
}
