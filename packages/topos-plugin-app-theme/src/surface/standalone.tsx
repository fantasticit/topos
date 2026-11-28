import { MediaSettings } from './MediaSettings.js';
import { DockIconSettings } from './DockIconSettings.js';
import {
  ActionButton as Button,
  ChoiceStrip,
  SelectField,
  SettingsGroup,
  SettingsRow,
  TextField,
} from '@topos/ui/v6.js';
import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  surfaceRootOptions,
  connectPluginSurface,
  type PluginSurfaceClient,
} from '@topos/plugin-ui-api';
import {
  SURFACE_BUTTON_CONFIG,
  useSurfaceAntdTheme,
} from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { useColorScheme } from '@topos/ui/shared/theme/use-scheme.js';

import {
  appearanceSnapshotOf,
  resolvedSchemeOf,
  type AppearanceSurfaceSnapshot,
  type SurfaceAppearance,
  type SurfaceThemePack,
} from './model.js';
import { ThemeCatalog } from './theme-catalog.js';
import { saveAndInstallThemePack } from './theme-install.js';
import { installedThemePack, removedThemePack } from './theme-pack.js';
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
  const dockCall = useCallback(
    (capability: string, input?: Readonly<Record<string, unknown>>) =>
      props.client.call(capability, input),
    [props.client],
  );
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
  // 嵌入页的预览与控件共用宿主有效配色，不能另按媒体查询解释保存值。
  const current = { ...snapshot.appearance, scheme: controlScheme };
  return (
    <ConfigProvider button={SURFACE_BUTTON_CONFIG} theme={surfaceTheme}>
      <main data-appearance-theme-context={props.inheritHostTheme ? 'host' : 'standalone'}>
        {props.inheritHostTheme ? null : (
          <header>
            <h1>外观</h1>
            <p>主题、壁纸、字体与动效</p>
          </header>
        )}
        {error === null ? null : (
          <div role="alert" className="error">
            {error}
          </div>
        )}
        <ThemeCatalog
          client={props.client}
          current={current}
          packs={snapshot.themePacks}
          onRefresh={refresh}
          apply={apply}
          install={install}
          iconPicker={<DockIconSettings call={dockCall} />}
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
        <MediaSettings client={props.client} />
        <TypographySection current={current} apply={apply} />
      </main>
    </ConfigProvider>
  );
}

function TypographySection(props: {
  readonly current: SurfaceAppearance;
  readonly apply: (patch: Partial<SurfaceAppearance>) => void;
}) {
  return (
    <SettingsGroup title="排版与辅助功能" id="typography">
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
        <ChoiceStrip
          label="减少动态效果"
          value={props.current.motion}
          items={[
            { id: 'system', label: '跟随系统' },
            { id: 'reduce', label: '始终减少' },
          ]}
          onChange={(motion) => props.apply({ motion: motion as SurfaceAppearance['motion'] })}
        />
      </SettingRow>
    </SettingsGroup>
  );
}

function SettingRow(props: {
  readonly label: string;
  readonly hint: string;
  readonly children: ReactNode;
}) {
  return (
    <SettingsRow title={props.label} description={props.hint}>
      {props.children}
    </SettingsRow>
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
      <TextField
        label={props.label}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => props.onCommit(value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            props.onCommit(value);
          }
        }}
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
      <SelectField
        label={props.label}
        value={props.value}
        onChange={(event) => props.onChange(Number(event.target.value))}
      >
        {props.options.map((value) => (
          <option key={value} value={value}>
            {value} px
          </option>
        ))}
      </SelectField>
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
    <ConfigProvider button={SURFACE_BUTTON_CONFIG} locale={zhCN}>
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
