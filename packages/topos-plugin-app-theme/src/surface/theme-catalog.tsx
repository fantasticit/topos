import { Button, Upload } from 'antd';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { themePackFromImage } from './image-theme.js';
import type { SurfaceAppearance, SurfaceThemePack } from './model.js';
import { ThemePreview } from './theme-preview.js';

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim() !== '' ? error.message : fallback;
}

export function SchemeSection(props: {
  readonly current: SurfaceAppearance;
  readonly apply: (patch: Partial<SurfaceAppearance>) => void;
}) {
  return (
    <section data-theme-section="scheme">
      <h2>主题</h2>
      <div className="scheme-grid">
        <SchemeOption scheme="light" current={props.current} apply={props.apply} />
        <SchemeOption scheme="dark" current={props.current} apply={props.apply} />
        <SchemeOption scheme="system" current={props.current} apply={props.apply} />
      </div>
    </section>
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
      type="text"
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
        <span className="scheme-preview" data-scheme-preview={props.scheme} aria-hidden>
          <span className="scheme-side" />
          <span className="scheme-body">
            <span className="scheme-bar" />
            <span className="scheme-cardlet">
              <i />
              <i />
              <i />
            </span>
          </span>
        </span>
        <span className="scheme-name">
          {label}
          {active ? <small>使用中</small> : null}
        </span>
      </span>
    </Button>
  );
}

export function ThemeCatalog(props: {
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
    <section data-theme-section="catalog">
      <div className="section-heading">
        <h2>样式</h2>
        <ThemePackageUpload install={props.install} onError={props.onError} />
      </div>
      <div className="theme-grid" data-theme-catalog>
        {props.packs.map((pack) => {
          const active = pack.id === props.current.themeId;
          return (
            <div className="theme-card" data-active={String(active)} key={pack.id}>
              <Button
                type="text"
                className="theme-pick"
                data-theme-option={pack.id}
                aria-pressed={active}
                onClick={() => props.apply({ themeId: pack.id })}
              >
                <span className="theme-card-content">
                  <ThemePreview pack={pack} />
                  <span className="theme-meta">
                    <span className="theme-name">{pack.name}</span>
                    {active ? <small>使用中</small> : null}
                  </span>
                </span>
              </Button>
              {pack.origin === 'user' ? (
                <Button
                  type="text"
                  size="small"
                  className="theme-remove"
                  aria-label={`删除主题 ${pack.name}`}
                  onClick={() => remove(pack)}
                >
                  删除
                </Button>
              ) : null}
            </div>
          );
        })}
        <ImageThemeUpload scheme={props.current.scheme} install={props.install} />
      </div>
    </section>
  );
}

function ImageThemeUpload(props: {
  readonly scheme: SurfaceAppearance['scheme'];
  readonly install: (pack: SurfaceThemePack) => void;
}) {
  return (
    <div className="theme-upload" data-theme-create-from-image>
      <Upload
        accept="image/*"
        maxCount={1}
        showUploadList={false}
        beforeUpload={(file) => {
          void themePackFromImage(file, props.scheme).then((pack) => {
            if (pack !== undefined) {
              props.install(pack);
            }
          });
          return false;
        }}
      >
        <span className="theme-upload-hit">
          <i aria-hidden />
          <span>从图片创建</span>
        </span>
      </Upload>
    </div>
  );
}

function ThemePackageUpload(props: {
  readonly install: (pack: SurfaceThemePack) => void;
  readonly onError: (message: string) => void;
}) {
  return (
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
      <Button data-theme-install-package>安装主题包</Button>
    </Upload>
  );
}
