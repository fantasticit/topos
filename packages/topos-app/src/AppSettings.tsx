import { useState } from 'react';
import { Button, Modal } from 'antd';
import { X } from 'lucide-react';

import type { Appearance } from './appearance.js';
import type { AppAction, AppState } from './app-state.js';
import type { ListedModel } from './live-state.js';
import { ModelCenter } from './ModelCenter.js';
import { UserCenter } from './UserCenter.js';
import { ThemeCenter } from './ThemeCenter.js';
import { NATIVE_SKIN, type SkinManifest } from './skin.js';
import nav from './nav-item.module.css';
import styles from './app-settings.module.css';

type SettingsPane = 'appearance' | 'model' | 'user';

/** 每一格的标题。**一处定义**：导航按钮与右侧表头各写一遍必然漂移。 */
const PANE_TITLES: Readonly<Record<SettingsPane, string>> = {
  appearance: '外观',
  model: '模型',
  user: '个人',
};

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
  /**
   * 用户希望被怎么称呼，与保存它的口子。
   *
   * **`onSaveName` 不给就不摆这一格**：摆一个存不下去的输入框，比没有这一格糟得多。
   */
  displayName?: string | undefined;
  onSaveName?: ((displayName: string) => void) | undefined;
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
          {props.onSaveName === undefined ? null : (
            <Button
              type="text"
              block
              className={nav.item ?? ''}
              data-settings-pane="user"
              data-active={String(pane === 'user')}
              onClick={() => {
                setPane('user');
              }}
            >
              个人
            </Button>
          )}
        </aside>
        <section className={styles.body}>
          <header className={styles.header}>
            <strong>{PANE_TITLES[pane]}</strong>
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
          {pane === 'user' && props.onSaveName !== undefined ? (
            <UserCenter
              {...(props.displayName === undefined ? {} : { displayName: props.displayName })}
              onSaveName={props.onSaveName}
            />
          ) : null}
        </section>
      </div>
    </Modal>
  );
}
