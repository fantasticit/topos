import { useState } from 'react';
import { Button, Empty, Form, Input, Modal } from 'antd';
import { X } from 'lucide-react';

import type { AppAction, AppState } from './app-state.js';
import type { ListedModel } from './live-state.js';
import { contrastPair, nextScheme } from './theme.js';
import nav from './nav-item.module.css';
import styles from './app-settings.module.css';

type SettingsPane = 'appearance' | 'model';

export function AppSettings(props: {
  scheme: AppState['scheme'];
  dispatch: (action: AppAction) => void;
  models?: readonly ListedModel[];
  lastError?: string;
  onSaveModel?: (draft: Record<string, unknown>) => void;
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
          <button
            type="button"
            className={nav.item}
            data-settings-pane="appearance"
            data-active={String(pane === 'appearance')}
            onClick={() => {
              setPane('appearance');
            }}
          >
            外观
          </button>
          <button
            type="button"
            className={nav.item}
            data-settings-pane="model"
            data-active={String(pane === 'model')}
            onClick={() => {
              setPane('model');
            }}
          >
            模型
          </button>
        </aside>
        <section className={styles.body}>
          <header className={styles.header}>
            <strong>{pane === 'appearance' ? '外观' : '模型'}</strong>
            <Button
              type="text"
              data-close-settings="true"
              icon={<X size={16} />}
              onClick={() => {
                props.dispatch({ type: 'close-settings' });
              }}
            />
          </header>
          {pane === 'appearance' ? (
            <AppearanceBody scheme={props.scheme} dispatch={props.dispatch} />
          ) : null}
          {pane === 'model' ? (
            <ModelBody
              models={models}
              {...(props.onSaveModel === undefined ? {} : { onSaveModel: props.onSaveModel })}
            />
          ) : null}
        </section>
      </div>
    </Modal>
  );
}

function AppearanceBody(props: {
  scheme: AppState['scheme'];
  dispatch: (action: AppAction) => void;
}) {
  return (
    <p>
      <Button
        data-scheme-toggle="true"
        onClick={() => {
          props.dispatch({ type: 'scheme', scheme: nextScheme(props.scheme) });
        }}
      >
        主题
      </Button>
      <span data-contrast={contrastPair(props.scheme).foreground} hidden />
    </p>
  );
}

function ModelBody(props: {
  models: readonly ListedModel[];
  onSaveModel?: (draft: Record<string, unknown>) => void;
}) {
  return (
    <>
      <Form
        layout="vertical"
        onFinish={(values: {
          id: string;
          displayName: string;
          baseUrl: string;
          model: string;
          apiKey: string;
        }) => {
          props.onSaveModel?.({
            id: values.id,
            displayName: values.displayName,
            baseUrl: values.baseUrl,
            model: values.model,
            fillUsage: [],
            apiKey: values.apiKey,
          });
        }}
      >
        <Form.Item name="id" label="标识" rules={[{ required: true }]}>
          <Input data-model-id="true" />
        </Form.Item>
        <Form.Item name="displayName" label="名称" rules={[{ required: true }]}>
          <Input />
        </Form.Item>
        <Form.Item name="baseUrl" label="端点" rules={[{ required: true }]}>
          <Input data-model-base-url="true" placeholder="http://127.0.0.1:11434/v1" />
        </Form.Item>
        <Form.Item name="model" label="模型" rules={[{ required: true }]}>
          <Input data-model-name="true" />
        </Form.Item>
        <Form.Item name="apiKey" label="密钥">
          <Input.Password data-model-key="true" />
        </Form.Item>
        <Button htmlType="submit" type="primary" data-model-save="true">
          保存并选用
        </Button>
      </Form>
      {props.models.length === 0 ? <Empty /> : null}
      {props.models.map((profile) => (
        <article
          key={profile.id}
          hidden
          data-model-profile={profile.id}
          data-model-key-set={String(profile.apiKeySet)}
        />
      ))}
    </>
  );
}
