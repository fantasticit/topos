/** 审阅工具独立浮动，不占用应用的标题栏和内容阅读轴。 */
import { Button, ConfigProvider, Select } from 'antd';
import { useState } from 'react';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import type { DraftEntry, DraftScene } from './surface-draft-loader.js';
export function DraftControls(props: {
  readonly entries: readonly DraftEntry[];
  readonly entry: DraftEntry;
  readonly scene: DraftScene;
  readonly scheme: 'light' | 'dark';
}) {
  const [minimized, setMinimized] = useState(false);
  const query = new URLSearchParams(location.search);
  const navigate = (patch: Record<string, string>) => {
    const url = new URL(location.href);
    for (const [key, value] of Object.entries(patch)) {
      url.searchParams.set(key, value);
    }
    location.assign(url);
  };
  return (
    <ConfigProvider theme={antdTheme(props.scheme)}>
      <aside className="surface-draft-controls" aria-label="初稿审阅工具">
        <div className="surface-draft-control-heading">
          <small>本地样例 · 不调用真实能力</small>
          <Button size="small" type="text" onClick={() => setMinimized(!minimized)}>
            {minimized ? '展开' : '收起'}
          </Button>
        </div>
        {minimized ? null : (
          <>
            <Select
              aria-label="预览场景"
              size="small"
              value={`${props.entry.key}:${props.scene.view}`}
              onChange={(value) => {
                const [entry, view] = value.split(':');
                navigate({ entry: entry!, view: view! });
              }}
              options={props.entries.flatMap((entry) =>
                entry.module.previewScenes.map((scene) => ({
                  value: `${entry.key}:${scene.view}`,
                  label: scene.title,
                })),
              )}
            />
            <div className="surface-draft-control-row">
              <Select
                aria-label="预览状态"
                size="small"
                value={query.get('state') ?? 'main'}
                onChange={(state) => navigate({ state })}
                options={[
                  { value: 'main', label: '有数据' },
                  { value: 'empty', label: '空态' },
                  { value: 'loading', label: '加载' },
                  { value: 'error', label: '失败' },
                  { value: 'disconnected', label: '未连接' },
                ]}
              />
              <Select
                aria-label="预览主题"
                size="small"
                value={props.scheme}
                onChange={(scheme) => navigate({ scheme })}
                options={[
                  { value: 'light', label: '亮色' },
                  { value: 'dark', label: '暗色' },
                ]}
              />
            </div>
          </>
        )}
      </aside>
    </ConfigProvider>
  );
}
