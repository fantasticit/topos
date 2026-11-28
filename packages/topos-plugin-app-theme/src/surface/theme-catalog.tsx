import { navigateAppearanceChoice } from './appearance-choice-navigation.js';
import { ThemePreview } from './theme-preview.js';
import { exportThemePack } from './theme-export.js';
import { ThemeImportDialog } from './ThemeImportDialog.js';
import { ActionButton as Button, SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { Select } from 'antd';
import type { ReactNode } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import type { SurfaceAppearance, SurfaceThemePack } from './model.js';

export function SchemeSection(props: {
  readonly current: SurfaceAppearance;
  readonly apply: (patch: Partial<SurfaceAppearance>) => void;
}) {
  return (
    <SettingsRow title="显示模式">
      <div
        className="scheme-grid"
        role="group"
        aria-label="显示模式"
        onKeyDown={(event) => navigateAppearanceChoice(event, 'button[data-scheme-option]')}
      >
        <SchemeOption scheme="light" current={props.current} apply={props.apply} />
        <SchemeOption scheme="dark" current={props.current} apply={props.apply} />
        <SchemeOption scheme="system" current={props.current} apply={props.apply} />
      </div>
    </SettingsRow>
  );
}

function SchemeOption(props: {
  readonly scheme: 'light' | 'dark' | 'system';
  readonly current: SurfaceAppearance;
  readonly apply: (patch: Partial<SurfaceAppearance>) => void;
}) {
  const active = (props.current.schemePreference ?? props.current.scheme) === props.scheme;
  const label = { light: '浅色', dark: '深色', system: '跟随系统' }[props.scheme];
  return (
    <Button
      emphasis="tool"
      className="scheme-option"
      data-scheme-option={props.scheme}
      data-active={String(active)}
      aria-label={label}
      aria-pressed={active}
      onClick={() =>
        props.apply(
          props.scheme === 'system'
            ? { schemePreference: 'system' }
            : { scheme: props.scheme, schemePreference: props.scheme },
        )
      }
    >
      <span className="scheme-content">
        <span className="scheme-preview-frame" aria-hidden>
          <span className="scheme-preview">
            <ModeThumbnail dark={props.scheme === 'dark'} />
            {props.scheme === 'system' ? (
              <span className="scheme-split">
                <ModeThumbnail dark />
              </span>
            ) : null}
          </span>
        </span>
        <span className="scheme-name">{label}</span>
      </span>
    </Button>
  );
}

export function ThemeCatalog(props: {
  readonly client: PluginSurfaceClient;
  readonly current: SurfaceAppearance;
  readonly packs: readonly SurfaceThemePack[];
  readonly iconPicker?: ReactNode;
  readonly onRefresh?: () => void;
  readonly apply: (patch: Partial<SurfaceAppearance>) => void;
  readonly install: (pack: SurfaceThemePack) => void | Promise<void>;
  readonly onRemove: (id: string) => void;
  readonly onError: (message: string) => void;
}) {
  const remove = (pack: SurfaceThemePack) => {
    void props.client
      .callControl('theme.skin.remove', { id: pack.id })
      .then(() => props.onRemove(pack.id))
      .catch(() => props.onError('主题未能删除。请重试；若问题持续，请联系管理员。'));
  };
  const selected = props.packs.find((pack) => pack.id === props.current.themeId);
  return (
    <SettingsGroup title="主题" id="scheme">
      <SettingsRow title="主题">
        <Select
          className="theme-select"
          aria-label="主题"
          value={props.current.themeId}
          options={props.packs.map((pack) => ({
            value: pack.id,
            label: (
              <span className="theme-choice-label">
                <ThemePreview pack={pack} />
                {pack.name}
              </span>
            ),
          }))}
          onChange={(themeId) => props.apply({ themeId })}
        />
      </SettingsRow>
      <SchemeSection current={props.current} apply={props.apply} />
      {props.iconPicker}
      <SettingsRow title="本地主题">
        <ThemeImportDialog install={props.install} />
        {selected ? <Button onClick={() => exportThemePack(selected)}>导出主题</Button> : null}
        <Button
          onClick={() =>
            void props.client
              .callControl('theme.skin.reveal')
              .catch(() => props.onError('主题目录未能打开，请确认后台连接后重试。'))
          }
        >
          打开目录
        </Button>
        {props.onRefresh ? (
          <Button emphasis="tool" onClick={props.onRefresh}>
            刷新
          </Button>
        ) : null}
        {selected?.origin === 'user' ? (
          <Button emphasis="tool" onClick={() => remove(selected)}>
            删除主题
          </Button>
        ) : null}
      </SettingsRow>
    </SettingsGroup>
  );
}

/** 完整窗口分别绘制，系统预览裁切深色那一半，避免透明遮罩破坏内容层级。 */
function ModeThumbnail(props: { readonly dark: boolean }) {
  return (
    <span className="mode-thumbnail" data-preview-tone={props.dark ? 'dark' : 'light'}>
      <span className="mode-sidebar">
        <i />
        <b />
        <b />
      </span>
      <span className="mode-bubble" />
      <span className="mode-lines">
        <i />
        <i />
        <i />
      </span>
      <span className="mode-input">
        <i />
      </span>
    </span>
  );
}
