import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import { ColorPicker, ConfigProvider, Segmented, Select } from 'antd';
import { Button, Input, Slider, Switch, useIllustratedControls } from '@topos/ui/controls.js';
import zhCN from 'antd/locale/zh_CN';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  surfaceRootOptions,
  connectPluginSurface,
  type PluginSurfaceClient,
} from '@topos/plugin-ui-api';
import { useSurfaceAntdTheme } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { useColorScheme } from '@topos/ui/shared/theme/use-scheme.js';

import {
  appearanceSnapshotOf,
  resolvedSchemeOf,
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
import { saveAndInstallThemePack } from './theme-install.js';
import { SchemeSection, ThemeCatalog } from './theme-catalog.js';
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

function systemScheme(): SurfaceAppearance['scheme'] {
  return typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

/** embedded 控件跟随宿主已渲染档位；独立页在宿主状态到达前以自己的快照为准。 */
export function controlSchemeOf(
  inheritHostTheme: boolean,
  hostScheme: SurfaceAppearance['scheme'],
  currentScheme: SurfaceAppearance['scheme'],
): SurfaceAppearance['scheme'] {
  return inheritHostTheme ? hostScheme : currentScheme;
}

function AppearanceSurface(props: {
  readonly client: PluginSurfaceClient;
  readonly inheritHostTheme: boolean;
}) {
  const hostScheme = useColorScheme();
  const [system, setSystem] = useState(systemScheme);
  const [snapshot, setSnapshot] = useState<AppearanceSurfaceSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const applyVersion = useRef(0);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => setSystem(media.matches ? 'dark' : 'light');
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const refresh = useCallback(() => {
    setError(null);
    void loadSnapshot(props.client).then(setSnapshot, () =>
      setError('外观设置暂时无法读取。请重试。'),
    );
  }, [props.client]);
  useEffect(() => {
    refresh();
    return () => {
      void props.client.call('appearance.clearPreview');
    };
  }, [props.client, refresh]);
  const apply = (patch: Partial<SurfaceAppearance>) => {
    if (snapshot === null) {
      return;
    }
    const previous = snapshot;
    const version = ++applyVersion.current;
    const next = { ...snapshot.appearance, ...patch };
    const appearance = { ...next, scheme: resolvedSchemeOf(next, system) };
    setError(null);
    setSnapshot({ ...snapshot, appearance });
    void props.client.call('appearance.applyTheme', { appearance: patch }).catch(async () => {
      const restored = await loadSnapshot(props.client).catch(() => null);
      if (applyVersion.current !== version) {
        return;
      }
      setSnapshot(restored ?? previous);
      setError(
        restored === null
          ? '外观设置未能保存，当前状态无法确认。请刷新页面后重试。'
          : '外观设置未能保存，已恢复上次保存的设置。请重试。',
      );
    });
  };
  const install = async (pack: SurfaceThemePack) => {
    await saveAndInstallThemePack(props.client, pack);
    setSnapshot((current) => (current === null ? current : installedThemePack(current, pack)));
  };
  const resolvedScheme =
    snapshot === null ? hostScheme : resolvedSchemeOf(snapshot.appearance, system);
  const controlScheme = controlSchemeOf(props.inheritHostTheme, hostScheme, resolvedScheme);
  const motion = snapshot?.appearance.motion;
  useEffect(() => {
    if (!props.inheritHostTheme) {
      document.documentElement.dataset.scheme = controlScheme;
    }
  }, [props.inheritHostTheme, controlScheme]);
  useEffect(() => {
    if (!props.inheritHostTheme && motion !== undefined) {
      document.documentElement.dataset.motion = motion;
    }
  }, [props.inheritHostTheme, motion]);
  const surfaceTheme = useSurfaceAntdTheme(controlScheme, snapshot?.appearance.typeSize);
  if (snapshot === null) {
    return (
      <div className="state">
        {error ?? '正在读取外观设置…'}
        {error === null ? null : <Button onClick={refresh}>重试</Button>}
      </div>
    );
  }
  const current = { ...snapshot.appearance, scheme: resolvedScheme };
  const currentPack = snapshot.themePacks.find((pack) => pack.id === current.themeId);
  const savePack = (pack: SurfaceThemePack) => {
    void install(pack).catch(() => setError('主题未能保存。请重试；若问题持续，请联系管理员。'));
  };
  return (
    <ConfigProvider theme={surfaceTheme}>
      <main data-appearance-theme-context={props.inheritHostTheme ? 'host' : 'standalone'}>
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
        <ThemeCatalog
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
                .call('appearance.applyTheme', {
                  appearance: { themeId: next.appearance.themeId },
                })
                .catch(() => {
                  refresh();
                  setError('外观设置未能保存。请刷新页面后重试。');
                });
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
        <TypographySection
          current={current}
          translucencyAvailable={snapshot.translucencyAvailable}
          apply={apply}
        />
      </main>
    </ConfigProvider>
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
  readonly translucencyAvailable: boolean;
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
        {/* 没有侧栏原生材质时侧栏本就是实色，不摆一个恒为禁用的开关（topos-windows-solid-sidebar）。 */}
        {props.translucencyAvailable ? (
          <SettingRow label="降低侧栏透明度" hint="关闭侧栏透明效果，使用实色背景。">
            <Switch
              checked={props.current.reduceTransparency === true}
              onChange={(reduceTransparency) => props.apply({ reduceTransparency })}
              aria-label="降低侧栏透明度"
            />
          </SettingRow>
        ) : null}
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
  const illustrated = useIllustratedControls();
  return (
    <SettingRow
      label={props.label}
      hint={illustrated ? '拖动或使用方向键选择字号（像素）。' : '从可用档位中选择。'}
    >
      {illustrated ? (
        <Slider
          ariaLabelForHandle={props.label}
          min={props.options[0] ?? props.value}
          max={props.options.at(-1) ?? props.value}
          marks={Object.fromEntries(props.options.map((value) => [value, String(value)]))}
          step={null}
          value={props.value}
          onChange={props.onChange}
        />
      ) : (
        <Select
          value={props.value}
          options={props.options.map((value) => ({ value, label: `${String(value)} px` }))}
          onChange={props.onChange}
        />
      )}
    </SettingRow>
  );
}

export async function mountAppearanceSurface(
  element: HTMLElement,
  providedClient?: PluginSurfaceClient,
  inheritHostTheme = providedClient !== undefined,
): Promise<() => void> {
  const ownsClient = providedClient === undefined;
  const client =
    providedClient ??
    (await connectPluginSurface('appearance-settings', { waitForThemeCommit: true }));
  const root = createRoot(element, surfaceRootOptions());
  root.render(
    <ConfigProvider locale={zhCN}>
      <AppearanceSurface client={client} inheritHostTheme={inheritHostTheme} />
    </ConfigProvider>,
  );
  return () => {
    root.unmount();
    if (ownsClient) {
      client.close();
    }
  };
}

const element = document.querySelector<HTMLElement>(
  '[data-plugin-standalone="appearance-settings"]',
);
if (element !== null) {
  void mountAppearanceSurface(element).catch(() => {
    element.dataset.surfaceState = 'failed';
    element.textContent = '外观设置暂时无法打开。请检查插件状态后重试。';
  });
}
