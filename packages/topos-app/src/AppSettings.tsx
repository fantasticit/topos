import { useState } from 'react';
import { Button, Modal } from 'antd';
import { X } from 'lucide-react';

import type { Appearance } from './appearance.js';
import type { AppAction, AppState } from './app-state.js';
import type { ListedModel } from './live-state.js';
import { ModelCenter } from './ModelCenter.js';
import { ThemeCenter } from './ThemeCenter.js';
import { NATIVE_SKIN, type SkinManifest } from './skin.js';
import nav from './nav-item.module.css';
import styles from './app-settings.module.css';

type SettingsPane = 'appearance' | 'model';

export function AppSettings(props: {
  scheme: AppState['scheme'];
  font?: Appearance['font'];
  typeSize?: Appearance['typeSize'];
  skin?: SkinManifest;
  skins?: readonly SkinManifest[];
  dispatch: (action: AppAction) => void;
  models?: readonly ListedModel[];
  /** 这一刻在用的那个模型档案。**不给即不标**——猜一个"当前"比不标更糟。 */
  currentModelId?: string | null | undefined;
  lastError?: string;
  onSaveModel?: (draft: Record<string, unknown>) => void;
  /** 当前指定给看图用的模型档案；`onPickVision` 不给即不摆那个入口。 */
  visionId?: string | null | undefined;
  onPickVision?: ((profileId: string | null) => void) | undefined;
}) {
  const models = props.models ?? [];
  const [pane, setPane] = useState<SettingsPane>('appearance');
  return (
    <Modal
      open
      footer={null}
      closable={false}
      width={880}
      centered
      classNames={{ container: styles.shell ?? '' }}
      styles={{ container: { padding: 0, overflow: 'hidden' } }}
    >
      <div data-overlay="settings" className={styles.overlay}>
        <aside className={styles.nav}>
          <Button
            type="text"
            block
            className={nav.item ?? ''}
            data-settings-pane="appearance"
            data-active={String(pane === 'appearance')}
            onClick={() => {
              setPane('appearance');
            }}
          >
            外观
          </Button>
          <Button
            type="text"
            block
            className={nav.item ?? ''}
            data-settings-pane="model"
            data-active={String(pane === 'model')}
            onClick={() => {
              setPane('model');
            }}
          >
            模型
          </Button>
        </aside>
        <section className={styles.body}>
          <header className={styles.header}>
            <strong>{pane === 'appearance' ? '外观' : '模型'}</strong>
            <Button
              type="text"
              aria-label="关闭设置"
              data-close-settings="true"
              icon={<X size={16} />}
              onClick={() => {
                props.dispatch({ type: 'close-settings' });
              }}
            />
          </header>
          {pane === 'appearance' ? (
            <ThemeCenter
              scheme={props.scheme}
              font={props.font ?? 'ui-sans-serif, system-ui, sans-serif'}
              typeSize={props.typeSize ?? 15}
              skin={props.skin ?? NATIVE_SKIN}
              skins={props.skins ?? []}
              dispatch={props.dispatch}
            />
          ) : null}
          {pane === 'model' ? (
            <ModelCenter
              models={models}
              {...(props.currentModelId === undefined
                ? {}
                : { currentModelId: props.currentModelId })}
              {...(props.onSaveModel === undefined ? {} : { onSaveModel: props.onSaveModel })}
              {...(props.visionId === undefined ? {} : { visionId: props.visionId })}
              {...(props.onPickVision === undefined ? {} : { onPickVision: props.onPickVision })}
            />
          ) : null}
        </section>
      </div>
    </Modal>
  );
}
