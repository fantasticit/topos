import {
  Button,
  ColorPicker,
  ConfigProvider,
  Input,
  Segmented,
  Select,
  Slider,
  Switch,
  Upload,
} from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { connectPluginSurface, type PluginSurfaceClient } from '@topos/plugin-ui-api';

import { themePackFromImage } from './image-theme.js';
import {
  appearanceSnapshotOf,
  type AppearanceSurfaceSnapshot,
  type SurfaceAppearance,
  type SurfaceThemePack,
} from './model.js';
import {
  hasWallpaper,
  installedThemePack,
  overlayOf,
  removedThemePack,
  themePackWithOverlay,
  themePackWithoutOverlay,
  type SurfaceOverlayPatch,
} from './theme-pack.js';
import { ThemePreview } from './theme-preview.js';
import { saveAndInstallThemePack } from './theme-install.js';
import './standalone.css';

const TYPE_SIZES = [12, 14, 15, 16, 17, 18, 20, 22];
const CODE_SIZES = [11, 12, 13, 14, 15, 16];

async function loadSnapshot(client: PluginSurfaceClient): Promise<AppearanceSurfaceSnapshot> {
  const snapshot = appearanceSnapshotOf(await client.call('appearance.tokens'));
  if (snapshot === null) {
    throw new Error('外观状态无法读取。');
  }
  return snapshot;
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim() !== '' ? error.message : fallback;
}

function AppearanceSurface(props: { readonly client: PluginSurfaceClient }) {
  const [snapshot, setSnapshot] = useState<AppearanceSurfaceSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void loadSnapshot(props.client).then(setSnapshot, (reason: unknown) =>
      setError(messageOf(reason, '外观设置暂时无法读取。')),
    );
    return () => {
      void props.client.call('appearance.clearPreview');
    };
  }, [props.client]);
  const apply = (patch: Partial<SurfaceAppearance>) => {
    if (snapshot === null) {
      return;
    }
    const appearance = { ...snapshot.appearance, ...patch };
    setSnapshot({ ...snapshot, appearance });
    void props.client
      .call('appearance.applyTheme', { appearance })
      .catch((reason: unknown) => setError(messageOf(reason, '外观设置未能保存。请稍后重试。')));
  };
  const install = async (pack: SurfaceThemePack) => {
    await saveAndInstallThemePack(props.client, pack);
    setSnapshot((current) => (current === null ? current : installedThemePack(current, pack)));
  };
  if (snapshot === null) {
    return <div className="state">{error ?? '正在读取外观设置…'}</div>;
  }
  const current = snapshot.appearance;
  const currentPack = snapshot.themePacks.find((pack) => pack.id === current.themeId);
  const savePack = (pack: SurfaceThemePack) => {
    void install(pack).catch((reason: unknown) =>
      setError(messageOf(reason, '主题未能保存。请稍后重试。')),
    );
  };
  return (
    <main>
      <header>
        <h1>外观</h1>
        <p>主题、壁纸、字体与动效</p>
      </header>
      {error === null ? null : (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      <SchemeSection current={current} apply={apply} />
      <ThemePacks
        client={props.client}
        current={current}
        packs={snapshot.themePacks}
        apply={apply}
        install={savePack}
        onRemove={(id) => {
          const next = removedThemePack(snapshot, id);
          setSnapshot(next);
          if (next.appearance.themeId !== current.themeId) {
            void props.client
              .call('appearance.applyTheme', { appearance: next.appearance })
              .catch((reason: unknown) =>
                setError(messageOf(reason, '外观设置未能保存。请稍后重试。')),
              );
          }
        }}
        onError={setError}
      />
      {currentPack === undefined || !hasWallpaper(currentPack) ? null : (
        <OverlaySection
          client={props.client}
          pack={currentPack}
          scheme={current.scheme}
          onDraft={(pack) =>
            setSnapshot((value) => (value === null ? value : installedThemePack(value, pack)))
          }
          onCommit={savePack}
        />
      )}
      <TypographySection current={current} apply={apply} />
    </main>
  );
}

function SchemeSection(props: {
  readonly current: SurfaceAppearance;
  readonly apply: (patch: Partial<SurfaceAppearance>) => void;
}) {
  return (
    <section>
      <h2>主题</h2>
      <Segmented
        value={props.current.scheme}
        options={[
          { value: 'light', label: '浅色' },
          { value: 'dark', label: '深色' },
        ]}
        onChange={(scheme) => props.apply({ scheme: scheme as SurfaceAppearance['scheme'] })}
      />
    </section>
  );
}

function ThemePacks(props: {
  readonly client: PluginSurfaceClient;
  readonly current: SurfaceAppearance;
  readonly packs: readonly SurfaceThemePack[];
  readonly apply: (patch: Partial<SurfaceAppearance>) => void;
  readonly install: (pack: SurfaceThemePack) => void;
  readonly onRemove: (id: string) => void;
  readonly onError: (message: string) => void;
}) {
  const remove = (pack: SurfaceThemePack) => {
    void props.client
      .callControl('theme.skin.remove', { id: pack.id })
      .then(() => props.onRemove(pack.id))
      .catch((reason: unknown) => props.onError(messageOf(reason, '主题未能删除。')));
  };
  return (
    <section>
      <h2>样式</h2>
      <div className="theme-grid">
        {props.packs.map((pack) => (
          <div
            className="theme-card"
            data-active={String(pack.id === props.current.themeId)}
            key={pack.id}
          >
            <Button type="text" onClick={() => props.apply({ themeId: pack.id })}>
              <ThemePreview pack={pack} />
              <span>{pack.name}</span>
            </Button>
            {pack.origin === 'user' ? (
              <Button type="text" size="small" onClick={() => remove(pack)}>
                删除
              </Button>
            ) : null}
          </div>
        ))}
        <Upload
          accept="image/*"
          maxCount={1}
          showUploadList={false}
          beforeUpload={(file) => {
            void themePackFromImage(file, props.current.scheme).then((pack) => {
              if (pack !== undefined) {
                props.install(pack);
              }
            });
            return false;
          }}
        >
          <Button>从图片创建</Button>
        </Upload>
        <Upload
          accept="application/json,.json"
          maxCount={1}
          showUploadList={false}
          beforeUpload={(file) => {
            void file
              .text()
              .then((text) => JSON.parse(text) as SurfaceThemePack)
              .then(props.install)
              .catch(() => props.onError('主题包无法安装。请检查文件格式后重试。'));
            return false;
          }}
        >
          <Button>安装主题包</Button>
        </Upload>
      </div>
    </section>
  );
}

function OverlaySection(props: {
  readonly client: PluginSurfaceClient;
  readonly pack: SurfaceThemePack;
  readonly scheme: 'light' | 'dark';
  readonly onDraft: (pack: SurfaceThemePack) => void;
  readonly onCommit: (pack: SurfaceThemePack) => void;
}) {
  const overlay = overlayOf(props.pack, props.scheme);
  const preview = (patch: SurfaceOverlayPatch) => {
    const pack = themePackWithOverlay(props.pack, patch);
    props.onDraft(pack);
    void props.client.call('appearance.previewThemePack', { pack });
  };
  const commit = (patch: SurfaceOverlayPatch) =>
    props.onCommit(themePackWithOverlay(props.pack, patch));
  return (
    <section>
      <h2>壁纸叠加</h2>
      <div className="settings-panel">
        <SettingRow label="遮罩颜色" hint="叠加在壁纸之上的遮罩色。">
          <ColorPicker
            disabledAlpha
            showText
            value={overlay.maskColor}
            onChange={(value) => preview({ maskColor: value.toHexString().toUpperCase() })}
            onChangeComplete={(value) => commit({ maskColor: value.toHexString().toUpperCase() })}
          />
        </SettingRow>
        <OpacityRow
          label="遮罩不透明度"
          value={overlay.maskOpacity}
          preview={(value) => preview({ maskOpacity: value })}
          commit={(value) => commit({ maskOpacity: value })}
        />
        <OpacityRow
          label="面板不透明度"
          value={overlay.panelOpacity}
          preview={(value) => preview({ panelOpacity: value })}
          commit={(value) => commit({ panelOpacity: value })}
        />
        <div className="setting-row">
          <span className="hint">设置随当前壁纸保存。</span>
          <Button onClick={() => props.onCommit(themePackWithoutOverlay(props.pack))}>
            恢复默认
          </Button>
        </div>
      </div>
    </section>
  );
}

function OpacityRow(props: {
  readonly label: string;
  readonly value: number;
  readonly preview: (value: number) => void;
  readonly commit: (value: number) => void;
}) {
  return (
    <SettingRow label={props.label} hint={`${String(Math.round(props.value * 100))}%`}>
      <Slider
        min={0}
        max={100}
        value={Math.round(props.value * 100)}
        onChange={(value) => props.preview(value / 100)}
        onChangeComplete={(value) => props.commit(value / 100)}
      />
    </SettingRow>
  );
}

function TypographySection(props: {
  readonly current: SurfaceAppearance;
  readonly apply: (patch: Partial<SurfaceAppearance>) => void;
}) {
  return (
    <section>
      <h2>排版与动效</h2>
      <div className="settings-panel">
        <TextSetting
          label="界面字体"
          value={props.current.font}
          onCommit={(font) => props.apply({ font })}
        />
        <NumberSetting
          label="界面字号"
          value={props.current.typeSize}
          options={TYPE_SIZES}
          onChange={(typeSize) => props.apply({ typeSize })}
        />
        <TextSetting
          label="代码字体"
          value={props.current.monoFont}
          onCommit={(monoFont) => props.apply({ monoFont })}
        />
        <NumberSetting
          label="代码字号"
          value={props.current.codeSize}
          options={CODE_SIZES}
          onChange={(codeSize) => props.apply({ codeSize })}
        />
        <SettingRow label="减少动态效果" hint="跟随系统，或始终减少。">
          <Segmented
            value={props.current.motion}
            options={[
              { value: 'system', label: '跟随系统' },
              { value: 'reduce', label: '始终减少' },
            ]}
            onChange={(motion) => props.apply({ motion: motion as SurfaceAppearance['motion'] })}
          />
        </SettingRow>
        <SettingRow label="字体平滑" hint="使用系统字体抗锯齿。">
          <Switch
            checked={props.current.fontSmoothing}
            onChange={(fontSmoothing) => props.apply({ fontSmoothing })}
          />
        </SettingRow>
      </div>
    </section>
  );
}

function SettingRow(props: {
  readonly label: string;
  readonly hint: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="setting-row">
      <span className="setting-copy">
        <strong>{props.label}</strong>
        <span className="hint">{props.hint}</span>
      </span>
      <span className="setting-control">{props.children}</span>
    </div>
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
    <SettingRow label={props.label} hint="提交后生效。">
      <Input
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => props.onCommit(value)}
        onPressEnter={() => props.onCommit(value)}
      />
    </SettingRow>
  );
}

function NumberSetting(props: {
  readonly label: string;
  readonly value: number;
  readonly options: readonly number[];
  readonly onChange: (value: number) => void;
}) {
  return (
    <SettingRow label={props.label} hint="从可用档位中选择。">
      <Select
        value={props.value}
        options={props.options.map((value) => ({ value, label: `${String(value)} px` }))}
        onChange={props.onChange}
      />
    </SettingRow>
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
