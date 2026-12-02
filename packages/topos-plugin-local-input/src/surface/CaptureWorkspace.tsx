import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Empty, Input, Tabs } from 'antd';
import { randomSurfaceId, type PluginSurfaceClient } from '@topos/plugin-ui-api';
interface Capture {
  id: string;
  state: string;
  imageBase64?: string;
  mediaType?: string;
  width?: number;
  height?: number;
}
export function CaptureWorkspace({ client }: { client: PluginSurfaceClient }) {
  const [ready, setReady] = useState<boolean>();
  const [capture, setCapture] = useState<Capture>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const epoch = useRef(0);
  const invalidate = useCallback(() => {
    epoch.current++;
  }, []);
  const id = useRef<string | undefined>(undefined);
  useEffect(() => {
    let active = true;
    void client
      .callControl('local-input.readiness')
      .then((value) => {
        if (active) {
          setReady((value as { ready: boolean }).ready);
        }
      })
      .catch(() => {
        if (active) {
          setReady(false);
          setError('本机捕获状态读取失败，请关闭工作面后重试。');
        }
      });
    return () => {
      active = false;
      invalidate();
      if (id.current) {
        void client
          .callControl('local-input.capture.cancel', { id: id.current })
          .catch(() => undefined);
      }
    };
  }, [client, invalidate]);
  const start = async () => {
    if (!ready || id.current) {
      return;
    }
    const current = ++epoch.current;
    const requestId = randomSurfaceId();
    id.current = requestId;
    setBusy(true);
    setError('');
    setCapture(undefined);
    try {
      const result = (await client.callControl('local-input.capture.start', {
        id: requestId,
      })) as Capture;
      if (current !== epoch.current) {
        return;
      }
      if (result.state !== 'review') {
        throw new Error('CAPTURE_FAILED');
      }
      const image = (await client.callControl('local-input.capture.read', {
        id: result.id,
      })) as Capture;
      if (current === epoch.current) {
        setCapture(image);
      }
    } catch {
      if (current === epoch.current) {
        setError('截图未完成。请检查屏幕权限与本机捕获连接后重试。');
        id.current = undefined;
        void client
          .callControl('local-input.capture.cancel', { id: requestId })
          .catch(() => undefined);
      }
    } finally {
      if (current === epoch.current) {
        setBusy(false);
      }
    }
  };
  const discard = async () => {
    epoch.current++;
    const requestId = id.current;
    id.current = undefined;
    setCapture(undefined);
    setBusy(false);
    if (requestId) {
      try {
        await client.callControl('local-input.capture.cancel', { id: requestId });
      } catch {
        setError('未能确认捕获已停止，请检查本机状态后重试。');
      }
    }
  };
  const validImage =
    capture?.imageBase64 &&
    ['image/png', 'image/jpeg', 'image/webp'].includes(capture.mediaType ?? '');
  return (
    <main className="q4-product q4-product-workspace">
      {error && <p role="alert">{error}</p>}
      <p role="status" className="q4-product-note">
        {ready === undefined ? '正在读取连接状态…' : ''}
        {ready === false ? '本机屏幕捕获尚未连接，当前无法截图。' : ''}
      </p>
      <Tabs
        items={[
          {
            key: 'capture',
            label: '截图',
            children: (
              <div className="q4-product">
                <div className="q4-product-toolbar">
                  <Button
                    disabled={!ready || busy || Boolean(capture)}
                    loading={busy}
                    onClick={() => void start()}
                  >
                    选择屏幕区域
                  </Button>
                  <Button disabled={!id.current} onClick={() => void discard()}>
                    丢弃
                  </Button>
                  <Button disabled>矩形标注</Button>
                  <Button disabled>钉在屏幕</Button>
                </div>
                {validImage ? (
                  <>
                    <img
                      className="q4-product-media"
                      src={`data:${capture.mediaType};base64,${capture.imageBase64}`}
                      alt="本机截图"
                    />
                    <p className="q4-product-note">
                      {capture.width} × {capture.height} · 图片仅保留在本机内存
                    </p>
                    <Button
                      href={`data:${capture.mediaType};base64,${capture.imageBase64}`}
                      download="截图"
                    >
                      下载截图
                    </Button>
                  </>
                ) : (
                  <Empty description="尚未截取屏幕" />
                )}
                <p className="q4-product-note">
                  标注、原生钉图与图片附件回填尚未连接。您仍可使用系统截图工具并手动添加文件。
                </p>
              </div>
            ),
          },
          {
            key: 'handoff',
            label: '人工输入交接',
            children: (
              <div className="q4-product">
                <Empty description="目标应用选择与输入交接服务尚未连接" />
                <Input.TextArea aria-label="待插入文字" disabled rows={4} />
                <Button disabled>选择并确认目标</Button>
                <p className="q4-product-note">
                  不会读取或填写密码。目标变化、锁屏或授权过期后需重新确认。
                </p>
              </div>
            ),
          },
        ]}
      />
    </main>
  );
}
