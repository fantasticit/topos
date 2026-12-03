import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useWindowDraft } from '@/shared/ui/use-window-draft.js';
import type { NativeCall } from '../model/native-port.js';

interface LayoutDocument {
  revision: number;
  root: { kind: string; axis?: string; ratios?: number[] } | null;
}
function splitRoot(ratio: number) {
  return {
    kind: 'split',
    axis: 'x',
    ratios: [1 - ratio, ratio],
    children: [
      { kind: 'pane', surfaceRef: 'conversation' },
      { kind: 'pane', surfaceRef: 'task-workspace' },
    ],
  };
}
export function useDesktopLayout(props: {
  call: NativeCall;
  sessionId: string | null;
  enabled: boolean;
  restoreOpen?: boolean | undefined;
  open: () => void;
  close: () => void;
}) {
  const [document, setDocument] = useState<LayoutDocument | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const latest = useRef(props);
  const record = useRef<LayoutDocument | null>(null);
  const serial = useRef(Promise.resolve());
  latest.current = props;
  useWindowDraft(false, saving ? 1 : 0);
  const { call, sessionId, enabled } = props;
  // 布局文档属于窗口；切换会话不能清空比例并重读，否则正文会先按默认列宽重排。
  useEffect(() => {
    if (!enabled) {
      return;
    }
    let active = true;
    setDocument(null);
    record.current = null;
    void call('desktop.layout.read')
      .then((value) => {
        if (!active) {
          return;
        }
        const layout = value as LayoutDocument;
        record.current = layout;
        setDocument(layout);
        setError('');
        setResetKey((key) => key + 1);
        if (layout.root && latest.current.restoreOpen !== false) {
          latest.current.open();
        }
      })
      .catch(() => {
        if (active) {
          setError('布局暂不可读取，当前窗口布局保持可用。');
        }
      });
    return () => {
      active = false;
    };
  }, [call, enabled]);
  const change = (reset: boolean, ratio = 0.5, resize = false) => {
    serial.current = serial.current.then(async () => {
      const current = record.current;
      if (!current || latest.current.call !== call || latest.current.sessionId !== sessionId) {
        return;
      }
      setSaving(true);
      setError('');
      try {
        const result = (await call(reset ? 'desktop.layout.reset' : 'desktop.layout.save', {
          expectedRevision: current.revision,
          ...(reset ? {} : { root: splitRoot(ratio) }),
        })) as LayoutDocument;
        if (latest.current.call !== call || latest.current.sessionId !== sessionId) {
          return;
        }
        record.current = result;
        setDocument(result);
        if (!resize) {
          setResetKey((key) => key + 1);
        }
        if (reset) {
          latest.current.close();
        } else {
          latest.current.open();
        }
      } catch {
        setError('布局未能保存，请恢复连接后重新打开任务重试。');
      } finally {
        setSaving(false);
      }
    });
  };
  const ratio = document?.root?.ratios?.[1];
  return {
    error,
    resetKey,
    ready: document !== null && !saving,
    style:
      ratio === undefined
        ? {}
        : ({ '--transcript-preview-width': `${ratio * 100}%` } as CSSProperties),
    split: () => change(false),
    reset: () => change(true),
    saveRatio: (width: number, available: number) => {
      if (available > 0) {
        change(false, Math.max(0.1, Math.min(0.9, width / available)), true);
      }
    },
  };
}
