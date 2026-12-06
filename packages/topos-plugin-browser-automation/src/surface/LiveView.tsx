/**
 * 对话右侧「浏览器」页签（U30）：智能体操作浏览器时，用户看到的就是它此刻在用的那个标签页。
 *
 * - 约每 2 秒向后端取一帧（截图、地址）；不是视频流。新帧直接替换旧帧，没有淡入，减少动态效果时
 *   同样如此。帧旁标「画面更新于 n 秒前」，n 从收到这帧起每秒走。
 * - 三种状态：操作中（状态行 + 新鲜度 + 地址 + 画面 +「暂停并接管」）、已暂停（说明 + 画面 +
 *  「交还给智能体」）、空闲（一句空态）。状态由文字与图标表达，不只靠颜色。
 * - 页签只在本会话出现过浏览器操作之后才出现（向宿主报 `active`）；之后空闲时显示空态，不消失。
 * - 「暂停并接管」把那个标签页带到前台并暂停本会话的浏览器调用；带不到前台（标签页已不在）时不暂停。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from 'antd';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { Pause } from '@topos/ui/icons.js';
import { LIVE_FRAME, LIVE_PAUSE, LIVE_RESUME, type LiveFrame } from '../live-methods.js';
import {
  LIVE_IDLE,
  LIVE_OPERATING,
  LIVE_PAUSE_ACTION,
  LIVE_PAUSED,
  LIVE_RESUME_ACTION,
  liveAgeOf,
} from './browser-status.js';

/** 取帧间隔。 */
export const LIVE_POLL_MS = 2_000;

interface Shown {
  readonly frame: LiveFrame;
  /** 收到这一帧的时刻（毫秒）。 */
  readonly at: number;
}

function isFrame(answer: unknown): answer is LiveFrame {
  const state = (answer as { state?: unknown } | null)?.state;
  return state === 'idle' || state === 'operating' || state === 'paused';
}

/** 每秒走一格的「现在」；只在有画面时走。 */
function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) {
      return undefined;
    }
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [running]);
  return now;
}

function useLiveFrame(client: PluginSurfaceClient, sessionId: string) {
  const [shown, setShown] = useState<Shown>();
  const seen = useRef(false);
  const poll = useCallback(async () => {
    const answer = await client.callControl(LIVE_FRAME, { sessionId }).catch(() => undefined);
    if (!isFrame(answer)) {
      return;
    }
    setShown({ frame: answer, at: Date.now() });
    if (answer.state !== 'idle' && !seen.current) {
      seen.current = true;
      void client.report({ active: true }).catch(() => undefined);
    }
  }, [client, sessionId]);
  useEffect(() => {
    void client.report({ active: false }).catch(() => undefined);
    void poll();
    const timer = setInterval(() => void poll(), LIVE_POLL_MS);
    return () => clearInterval(timer);
  }, [client, poll]);
  return { shown, poll };
}

function FrameImage(props: { readonly frame: LiveFrame }) {
  const { frame } = props;
  if (frame.state === 'idle' || frame.image === undefined) {
    return null;
  }
  // 画面本身就是内容；替代文字由上方的地址与状态行承担。
  return (
    <img
      className="ba-live-frame"
      src={`data:image/jpeg;base64,${frame.image}`}
      alt=""
      data-browser-live-frame
    />
  );
}

export function LiveView(props: {
  readonly client: PluginSurfaceClient;
  readonly sessionId: string;
}) {
  const { client, sessionId } = props;
  const { shown, poll } = useLiveFrame(client, sessionId);
  const [busy, setBusy] = useState(false);
  const frame = shown?.frame;
  const now = useNow(frame?.state === 'operating');

  const act = (method: typeof LIVE_PAUSE | typeof LIVE_RESUME) => {
    if (busy) {
      return;
    }
    setBusy(true);
    client
      .callControl(method, { sessionId })
      .catch(() => undefined)
      // 状态以下一帧为准：暂停没成（标签页已不在）时那一帧仍是原状态。
      .then(() => poll())
      .finally(() => setBusy(false));
  };

  if (frame === undefined) {
    return null;
  }
  if (frame.state === 'idle') {
    return (
      <div className="ba-live" data-browser-live="idle">
        <p className="ba-live-idle">{LIVE_IDLE}</p>
      </div>
    );
  }
  const paused = frame.state === 'paused';
  const seconds = Math.max(0, Math.floor((now - (shown?.at ?? now)) / 1_000));
  return (
    <div className="ba-live" data-browser-live={frame.state}>
      <div className="ba-live-bar">
        {paused ? (
          <p className="ba-live-status">
            <Pause className="ba-live-glyph" size={14} aria-hidden="true" />
            <span>{LIVE_PAUSED}</span>
          </p>
        ) : (
          <p className="ba-live-status">
            <span className="ba-live-dot" aria-hidden="true" />
            <span>{LIVE_OPERATING}</span>
          </p>
        )}
        <Button
          type={paused ? 'primary' : 'default'}
          data-browser-live-action={paused ? 'resume' : 'pause'}
          loading={busy}
          aria-busy={busy}
          onClick={() => act(paused ? LIVE_RESUME : LIVE_PAUSE)}
        >
          {paused ? LIVE_RESUME_ACTION : LIVE_PAUSE_ACTION}
        </Button>
      </div>
      {paused ? null : (
        <div className="ba-live-meta">
          <span className="ba-live-url">{frame.url}</span>
          <span className="ba-live-age">{liveAgeOf(seconds)}</span>
        </div>
      )}
      <FrameImage frame={frame} />
    </div>
  );
}
