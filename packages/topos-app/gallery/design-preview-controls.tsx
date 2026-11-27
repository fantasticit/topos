import { Segmented, Select, Space, Typography } from 'antd';
import type { PreviewScene, PreviewState } from './design-preview-types.js';

export function DesignPreviewControls(props: {
  scenes: readonly PreviewScene[];
  scene: PreviewScene;
  state: PreviewState;
  scheme: 'light' | 'dark';
  onScene(value: string): void;
  onState(value: PreviewState): void;
  onScheme(value: 'light' | 'dark'): void;
}) {
  return (
    <div className="design-preview-controls" aria-label="图册预览控制">
      <Typography.Text type="secondary">本地样例</Typography.Text>
      <Space size={4}>
        <Select
          size="small"
          aria-label="预览场景"
          className="design-preview-scene-select"
          value={props.scene.id}
          onChange={props.onScene}
          options={props.scenes.map((scene) => ({
            label: scene.previewLabel ?? scene.title,
            value: scene.id,
          }))}
          popupMatchSelectWidth={220}
        />
        <Select
          size="small"
          aria-label="预览状态"
          className="design-preview-state-select"
          value={props.state}
          onChange={props.onState}
          options={[
            { label: '有数据', value: 'ready' },
            { label: '空态', value: 'empty' },
            { label: '加载', value: 'loading' },
            { label: '失败', value: 'error' },
            { label: '未连接', value: 'unconnected' },
          ]}
        />
        <Segmented
          size="small"
          aria-label="预览主题"
          value={props.scheme}
          onChange={(value) => props.onScheme(value as 'light' | 'dark')}
          options={[
            { label: '亮', value: 'light' },
            { label: '暗', value: 'dark' },
          ]}
        />
      </Space>
    </div>
  );
}
