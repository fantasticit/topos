/** 参考图编辑初稿：只有本地文件预览和确定性结果，不调用模型。 */
import { useState } from 'react';
import { Alert, Button, Checkbox, Input, Select, Segmented, Space, Tag, Upload } from 'antd';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { Blank, Draft, mountDraft, type DraftState } from './draft.js';
const before = new URL('./sample-document.svg', import.meta.url).href;
const after = new URL('./sample-edited.svg', import.meta.url).href;
function ImageEdit({ state }: { state: DraftState }) {
  const [image, setImage] = useState(state === 'empty' ? '' : before);
  const [prompt, setPrompt] = useState('保留版式，将标题改为“交付验收清单”，突出待确认的事项。');
  const [approved, setApproved] = useState(false);
  const [result, setResult] = useState(false);
  const [side, setSide] = useState('参考图');
  const [added, setAdded] = useState(false);
  const available = state !== 'disconnected';
  return (
    <div className="q4-compact q4-stack">
      <div className="q4-toolbar">
        <Tag>参考图编辑</Tag>
        <span className="q4-note">当前任务 · 项目资料</span>
      </div>
      {result ? (
        <Segmented
          aria-label="图片对比"
          options={['参考图', '编辑结果']}
          value={side}
          onChange={setSide}
        />
      ) : null}
      {image ? (
        <div className="q4-stage">
          <img
            className="q4-media"
            alt={side === '编辑结果' ? '编辑结果本地样例' : '参考图本地样例'}
            src={side === '编辑结果' && result ? after : image}
          />
        </div>
      ) : (
        <Blank title="尚未选择参考图" />
      )}
      <Space wrap>
        <Upload
          accept="image/png,image/jpeg,image/webp"
          showUploadList={false}
          beforeUpload={(file) => {
            if (file.size > 16_777_216) {
              return false;
            }
            const reader = new FileReader();
            reader.onload = () => {
              if (typeof reader.result === 'string') {
                setImage(reader.result);
                setResult(false);
              }
            };
            reader.readAsDataURL(file);
            return false;
          }}
        >
          <Button>{image ? '更换参考图' : '选择参考图'}</Button>
        </Upload>
        {image ? (
          <Button
            onClick={() => {
              setImage('');
              setResult(false);
            }}
          >
            移除
          </Button>
        ) : null}
      </Space>
      <SettingsGroup title="编辑模型">
        <SettingsRow title="模型" description="使用独立的 OpenAI 图像编辑模型。">
          <Select
            aria-label="图像编辑模型"
            value={available ? 'edit' : undefined}
            placeholder="选择模型"
            options={[{ value: 'edit', label: '图片编辑 · 本机档案' }]}
          />
        </SettingsRow>
      </SettingsGroup>
      <div className="q4-stack">
        <label htmlFor="q4-image-prompt">修改要求</label>
        <Input.TextArea
          id="q4-image-prompt"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          autoSize={{ minRows: 3, maxRows: 7 }}
        />
      </div>
      <Checkbox checked={approved} onChange={(event) => setApproved(event.target.checked)}>
        允许将此图片和修改要求发送至所选服务
      </Checkbox>
      <Alert
        type="info"
        showIcon
        title="保留原图"
        description="编辑结果作为新图片保存，不覆盖参考图。"
      />
      <div className="q4-actions">
        <Button
          onClick={() => {
            setResult(false);
            setAdded(false);
          }}
        >
          取消
        </Button>
        {result ? (
          <Button type="primary" onClick={() => setAdded(true)}>
            添加到草稿
          </Button>
        ) : (
          <Button
            type="primary"
            disabled={!approved || !image || !prompt.trim() || !available}
            onClick={() => {
              setResult(true);
              setSide('编辑结果');
            }}
          >
            生成编辑结果
          </Button>
        )}
      </div>
      <p role="status" className="q4-note">
        {added ? '已添加到预览草稿，尚未发送。' : '预览中的生成结果为本地样例，不会发起模型请求。'}
      </p>
    </div>
  );
}
export function mountPluginSurface(element: HTMLElement) {
  return mountDraft(element, <Draft>{(state) => <ImageEdit state={state} />}</Draft>);
}

/** 仅供通用 gallery 发现，不注册产品路由。 */
export const previewEntryUrl = import.meta.url;
export const previewScenes = [
  { view: 'edit', title: '参考图编辑', placement: 'tab', icon: 'image-square' },
] as const;
