import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Checkbox, Empty, Input, Segmented, Upload } from 'antd';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { randomSurfaceId, type PluginSurfaceClient } from '@topos/plugin-ui-api';
interface Picture {
  mediaType: string;
  imageBase64: string;
}
const MEDIA = ['image/png', 'image/jpeg', 'image/webp'];
const suffix: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};
function readPicture(file: File): Promise<Picture> {
  return new Promise((resolve, reject) => {
    if (!MEDIA.includes(file.type) || file.size === 0 || file.size > 16777216) {
      reject(new Error('INVALID_FILE'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () =>
      resolve({ mediaType: file.type, imageBase64: String(reader.result).split(',')[1] ?? '' });
    reader.onerror = () => reject(new Error('READ_FAILED'));
    reader.readAsDataURL(file);
  });
}
export function ImageEditor({ client }: { client: PluginSurfaceClient }) {
  const [reference, setReference] = useState<Picture>();
  const [result, setResult] = useState<Picture>();
  const [ready, setReady] = useState<boolean>();
  const [prompt, setPrompt] = useState('');
  const [consent, setConsent] = useState(false);
  const [side, setSide] = useState<string>('reference');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const epoch = useRef(0);
  const invalidate = useCallback(() => {
    epoch.current++;
  }, []);
  const active = useRef<string | undefined>(undefined);
  const mounted = useRef(true);
  const refresh = async () => {
    try {
      const status = (await client.callControl('image-edit.readiness')) as { ready: boolean };
      if (mounted.current) {
        setReady(status.ready);
        setError('');
      }
    } catch {
      if (mounted.current) {
        setReady(false);
        setError('编辑模型状态读取失败，请重试。');
      }
    }
  };
  useEffect(() => {
    mounted.current = true;
    void client
      .callControl('image-edit.readiness')
      .then((value) => {
        if (mounted.current) {
          setReady((value as { ready: boolean }).ready);
        }
      })
      .catch(() => {
        if (mounted.current) {
          setReady(false);
          setError('编辑模型状态读取失败，请重试。');
        }
      });
    return () => {
      mounted.current = false;
      invalidate();
      if (active.current) {
        void client
          .callControl('image-edit.cancel', { operationId: active.current })
          .catch(() => undefined);
      }
    };
  }, [client, invalidate]);
  const choose = async (file: File) => {
    const current = ++epoch.current;
    setConsent(false);
    setResult(undefined);
    setSide('reference');
    setError('');
    try {
      const picture = await readPicture(file);
      if (current === epoch.current) {
        setReference(picture);
      }
    } catch {
      if (current === epoch.current) {
        setError('图片未能读取，请选择不超过 16 MiB 的 PNG、JPEG 或 WebP 图片。');
      }
    }
  };
  const generate = async () => {
    if (!reference || !ready || !consent || !prompt.trim() || active.current) {
      return;
    }
    const operationId = randomSurfaceId();
    active.current = operationId;
    const current = ++epoch.current;
    setBusy(true);
    setError('');
    setResult(undefined);
    try {
      const value = (await client.callControl('image-edit.start', {
        operationId,
        allowUpload: true,
        referenceBase64: reference.imageBase64,
        mediaType: reference.mediaType,
        prompt: prompt.trim(),
      })) as Picture;
      if (current !== epoch.current) {
        return;
      }
      if (
        !MEDIA.includes(value.mediaType) ||
        !value.imageBase64 ||
        value.imageBase64.length > 22369624
      ) {
        throw new Error('INVALID_RESULT');
      }
      atob(value.imageBase64);
      setResult(value);
      setSide('result');
    } catch {
      if (current === epoch.current) {
        setError('编辑未完成。请检查独立编辑模型与服务连接后重试，不会自动重发请求。');
      }
    } finally {
      if (active.current === operationId) {
        active.current = undefined;
      }
      if (current === epoch.current) {
        setBusy(false);
      }
    }
  };
  const cancel = async () => {
    epoch.current++;
    const operationId = active.current;
    active.current = undefined;
    setBusy(false);
    setResult(undefined);
    setSide('reference');
    if (operationId) {
      try {
        await client.callControl('image-edit.cancel', { operationId });
      } catch {
        if (mounted.current) {
          setError('未能确认服务请求已停止，迟到结果不会显示；请核对提供方记录。');
        }
      }
    }
  };
  const picture = side === 'result' ? result : reference;
  return (
    <main className="q4-product q4-product-workspace">
      {error && (
        <div role="alert">
          {error}
          <Button onClick={() => void refresh()}>重新读取连接</Button>
        </div>
      )}
      {result && (
        <Segmented
          aria-label="图片对比"
          value={side}
          options={[
            { label: '参考图', value: 'reference' },
            { label: '编辑结果', value: 'result' },
          ]}
          onChange={setSide}
        />
      )}
      {picture ? (
        <img
          className="q4-product-media"
          src={`data:${picture.mediaType};base64,${picture.imageBase64}`}
          alt={side === 'result' ? '编辑结果' : '参考图'}
        />
      ) : (
        <Empty description="尚未选择参考图" />
      )}
      <div className="q4-product-toolbar">
        <Upload
          accept={MEDIA.join(',')}
          showUploadList={false}
          disabled={busy}
          beforeUpload={(file) => {
            void choose(file);
            return false;
          }}
        >
          <Button disabled={busy}>选择参考图</Button>
        </Upload>
        <Button
          disabled={!reference || busy}
          onClick={() => {
            invalidate();
            setReference(undefined);
            setResult(undefined);
            setConsent(false);
          }}
        >
          移除
        </Button>
      </div>
      <SettingsGroup title="编辑模型">
        <SettingsRow
          title="独立编辑模型"
          description="在插件配置中指派支持图片输入与图片输出的模型。"
        >
          <span role="status">
            {ready === undefined ? '正在读取…' : ''}
            {ready === true ? '已连接' : ''}
            {ready === false ? '未连接' : ''}
          </span>
        </SettingsRow>
      </SettingsGroup>
      <label htmlFor="image-edit-prompt">修改要求</label>
      <Input.TextArea
        id="image-edit-prompt"
        value={prompt}
        maxLength={16384}
        disabled={busy}
        rows={4}
        onChange={(event) => {
          setPrompt(event.target.value);
          setConsent(false);
        }}
      />
      <Checkbox
        checked={consent}
        disabled={busy}
        onChange={(event) => setConsent(event.target.checked)}
      >
        允许将此图片和修改要求发送至已配置的编辑服务
      </Checkbox>
      <p className="q4-product-note">
        保留原图，结果作为新图片下载。当前尚无图片附件回填入口，不会自动发送到任务。
      </p>
      <div className="q4-product-toolbar">
        <Button onClick={() => void cancel()}>取消</Button>
        <Button
          type="primary"
          loading={busy}
          disabled={!reference || !ready || !consent || !prompt.trim()}
          onClick={() => void generate()}
        >
          生成编辑结果
        </Button>
        {result && (
          <Button
            href={`data:${result.mediaType};base64,${result.imageBase64}`}
            download={`编辑结果.${suffix[result.mediaType]}`}
          >
            下载图片
          </Button>
        )}
      </div>
      {busy && <p role="status">正在编辑…</p>}
    </main>
  );
}
