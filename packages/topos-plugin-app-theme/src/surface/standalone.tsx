import { Button, ConfigProvider, Input, Segmented, Select, Switch, Upload } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { connectPluginSurface, type PluginSurfaceClient } from '@topos/plugin-ui-api';

import {
  appearanceSnapshotOf,
  type AppearanceSurfaceSnapshot,
  type SurfaceAppearance,
} from './model.js';
import './standalone.css';

const TYPE_SIZES = [12, 14, 16, 18, 20];
const CODE_SIZES = [11, 12, 13, 14, 16, 18];

async function loadSnapshot(client: PluginSurfaceClient): Promise<AppearanceSurfaceSnapshot> {
  const snapshot = appearanceSnapshotOf(await client.call('appearance.tokens'));
  if (snapshot === null) {
    throw new Error('外观状态无法读取。');
  }
  return snapshot;
}

function AppearanceSurface(props: { readonly client: PluginSurfaceClient }) {
  const [snapshot, setSnapshot] = useState<AppearanceSurfaceSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = () => {
    void loadSnapshot(props.client).then(setSnapshot, () => setError('外观设置暂时无法读取。'));
  };
  useEffect(refresh, [props.client]);
  const apply = (patch: Partial<SurfaceAppearance>) => {
    if (snapshot === null) {
      return;
    }
    const appearance = { ...snapshot.appearance, ...patch };
    setSnapshot({ ...snapshot, appearance });
    void props.client
      .call('appearance.applyTheme', { appearance })
      .catch(() => setError('外观设置未能保存。请稍后重试。'));
  };
  if (snapshot === null) {
    return <div className="state">{error ?? '正在读取外观设置…'}</div>;
  }
  const current = snapshot.appearance;
  return (
    <main>
      <header>
        <h1>外观</h1>
        <p>主题、字体与界面密度</p>
      </header>
      {error === null ? null : (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      <section>
        <h2>主题</h2>
        <Segmented
          value={current.scheme}
          options={[
            { value: 'light', label: '浅色' },
            { value: 'dark', label: '深色' },
          ]}
          onChange={(scheme) => apply({ scheme: scheme as SurfaceAppearance['scheme'] })}
        />
        <div className="row">
          <label htmlFor="theme-pack">样式</label>
          <Select
            id="theme-pack"
            value={current.themeId}
            options={snapshot.themePacks.map((pack) => ({ value: pack.id, label: pack.name }))}
            onChange={(themeId) => apply({ themeId })}
          />
        </div>
        <Upload
          accept="application/json,.json"
          maxCount={1}
          showUploadList={false}
          beforeUpload={(file) => {
            void file
              .text()
              .then((text) => JSON.parse(text) as unknown)
              .then((pack) => props.client.call('appearance.installThemePack', { pack }))
              .then(refresh)
              .catch(() => setError('主题包无法安装。请检查文件格式后重试。'));
            return false;
          }}
        >
          <Button>安装主题包</Button>
        </Upload>
      </section>
      <section>
        <h2>排版与动效</h2>
        <TextSetting label="界面字体" value={current.font} onCommit={(font) => apply({ font })} />
        <NumberSetting
          label="界面字号"
          value={current.typeSize}
          options={TYPE_SIZES}
          onChange={(typeSize) => apply({ typeSize })}
        />
        <TextSetting
          label="代码字体"
          value={current.monoFont}
          onCommit={(monoFont) => apply({ monoFont })}
        />
        <NumberSetting
          label="代码字号"
          value={current.codeSize}
          options={CODE_SIZES}
          onChange={(codeSize) => apply({ codeSize })}
        />
        <div className="row">
          <span>减少动态效果</span>
          <Segmented
            value={current.motion}
            options={[
              { value: 'system', label: '跟随系统' },
              { value: 'reduce', label: '始终减少' },
            ]}
            onChange={(motion) => apply({ motion: motion as SurfaceAppearance['motion'] })}
          />
        </div>
        <div className="row">
          <span>字体平滑</span>
          <Switch
            checked={current.fontSmoothing}
            onChange={(fontSmoothing) => apply({ fontSmoothing })}
          />
        </div>
      </section>
    </main>
  );
}

function TextSetting(props: {
  readonly label: string;
  readonly value: string;
  readonly onCommit: (value: string) => void;
}) {
  const [value, setValue] = useState(props.value);
  useEffect(() => setValue(props.value), [props.value]);
  return (
    <div className="row">
      <span>{props.label}</span>
      <Input
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => props.onCommit(value)}
        onPressEnter={() => props.onCommit(value)}
      />
    </div>
  );
}

function NumberSetting(props: {
  readonly label: string;
  readonly value: number;
  readonly options: readonly number[];
  readonly onChange: (value: number) => void;
}) {
  return (
    <div className="row">
      <span>{props.label}</span>
      <Select
        value={props.value}
        options={props.options.map((value) => ({ value, label: `${String(value)} px` }))}
        onChange={props.onChange}
      />
    </div>
  );
}

export async function mount(element: HTMLElement): Promise<void> {
  const client = await connectPluginSurface('appearance-settings');
  createRoot(element).render(
    <ConfigProvider locale={zhCN}>
      <AppearanceSurface client={client} />
    </ConfigProvider>,
  );
}

const root = document.querySelector<HTMLElement>('#root');
if (root !== null) {
  void mount(root).catch(() => {
    root.dataset.surfaceState = 'failed';
    root.textContent = '外观设置暂时无法打开。请检查插件状态后重试。';
  });
}
