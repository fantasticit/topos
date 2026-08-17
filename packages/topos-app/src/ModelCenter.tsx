import { useState } from 'react';
import { Button, Form, Input, Modal, Select, Tag } from 'antd';
import { Plus, X } from 'lucide-react';

import type { ListedModel } from './live-state.js';
import {
  DEFAULT_PROVIDER_ID,
  MODEL_CONFIG_KEY,
  profileDraftOf,
  providerGroups,
  providerOf,
} from './model-providers.js';
import styles from './model-center.module.css';

export function ModelCenter(props: {
  models: readonly ListedModel[];
  onSaveModel?: (draft: Record<string, unknown>) => void;
}) {
  const [editor, setEditor] = useState(false);
  return (
    <div data-model-center="true" className={styles.center}>
      <section className={styles.section}>
        <h3 className={styles.heading}>自定义模型</h3>
        <div className={styles.config}>
          <div>
            <div className={styles.configTitle}>本地配置文件</div>
            <p className={styles.configHint}>
              管理写入
              <code data-model-config-key={MODEL_CONFIG_KEY}>{MODEL_CONFIG_KEY}</code>
              的模型档案，与命令行共用同一份。
            </p>
          </div>
          <Button
            data-model-add="true"
            icon={<Plus size={14} />}
            onClick={() => {
              setEditor(true);
            }}
          >
            添加模型
          </Button>
        </div>
      </section>
      <section className={styles.section}>
        <h3 className={styles.heading}>已保存模型</h3>
        {props.models.length === 0 ? (
          <div data-model-empty="true" className={styles.empty}>
            <strong>还没有配置自定义模型</strong>
            <p>添加后会写入本地配置，并出现在聊天模型下拉里。</p>
          </div>
        ) : (
          <div className={styles.list}>
            {props.models.map((profile) => (
              <article
                key={profile.id}
                data-model-profile={profile.id}
                data-model-key-set={String(profile.apiKeySet)}
                className={styles.item}
              >
                <div className={styles.itemName}>{profile.displayName}</div>
                <div className={styles.itemMeta}>
                  {profile.model}
                  <span>{profile.apiKeySet ? '已配密钥' : '未配密钥'}</span>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
      <ModelEditor
        open={editor}
        onClose={() => {
          setEditor(false);
        }}
        onSave={(draft) => {
          props.onSaveModel?.(draft);
          setEditor(false);
        }}
      />
    </div>
  );
}

function ModelEditor(props: {
  open: boolean;
  onClose: () => void;
  onSave: (draft: Record<string, unknown>) => void;
}) {
  const [providerId, setProviderId] = useState(DEFAULT_PROVIDER_ID);
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState(providerOf(DEFAULT_PROVIDER_ID).baseUrl);
  const provider = providerOf(providerId);
  const draft = profileDraftOf({ providerId, model, apiKey, baseUrl });
  return (
    <Modal open={props.open} footer={null} closable={false} width={520} centered destroyOnHidden>
      <div data-model-editor="true" className={styles.editorBody}>
        <header className={styles.editorHead}>
          <div className={styles.editorTitle}>
            <strong>添加模型</strong>
            <Tag>仅支持 OpenAI 兼容协议 API</Tag>
          </div>
          <Button type="text" aria-label="关闭" icon={<X size={16} />} onClick={props.onClose} />
        </header>
        <Form layout="vertical" className={styles.form}>
          <Form.Item
            label={
              <span className={styles.providerLabel}>
                提供商
                {provider.docsUrl === undefined ? null : (
                  <a href={provider.docsUrl} target="_blank" rel="noreferrer">
                    查看文档
                  </a>
                )}
              </span>
            }
          >
            <Select
              data-model-provider="true"
              showSearch
              optionFilterProp="label"
              options={[...providerGroups()]}
              value={providerId}
              onChange={(next) => {
                setProviderId(next);
                setBaseUrl(providerOf(next).baseUrl);
              }}
            />
          </Form.Item>
          {provider.id === 'custom' ? (
            <Form.Item label="端点">
              <Input
                data-model-base-url="true"
                value={baseUrl}
                placeholder="http://127.0.0.1:11434/v1"
                onChange={(event) => {
                  setBaseUrl(event.target.value);
                }}
              />
            </Form.Item>
          ) : (
            <input type="hidden" data-model-base-url="true" value={baseUrl} readOnly />
          )}
          <Form.Item label="API Key">
            <Input.Password
              data-model-key="true"
              value={apiKey}
              placeholder="输入你的 API Key"
              onChange={(event) => {
                setApiKey(event.target.value);
              }}
            />
          </Form.Item>
          <Form.Item label="模型名称">
            <Input
              data-model-name="true"
              value={model}
              onChange={(event) => {
                setModel(event.target.value);
              }}
            />
          </Form.Item>
          <input type="hidden" data-model-id="true" value={draft.id} readOnly />
          <div className={styles.actions}>
            <Button data-model-editor-cancel="true" onClick={props.onClose}>
              取消
            </Button>
            <Button
              type="primary"
              data-model-save="true"
              disabled={model.trim() === '' || draft.baseUrl === ''}
              onClick={() => {
                props.onSave({ ...draft });
              }}
            >
              保存
            </Button>
          </div>
        </Form>
      </div>
    </Modal>
  );
}
