import { useState } from 'react';
import { Button, Form, Input, Modal, Select, Tag, Tooltip } from 'antd';
import { Eye, Pencil, Plus, X } from 'lucide-react';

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
  /** 这一刻在用的那个档案。**不给即不标**——猜一个"当前"比不标更糟。 */
  currentModelId?: string | null | undefined;
  onSaveModel?: (draft: Record<string, unknown>) => void;
  /** 当前指定给**看图**用的那个档案。`null`/缺省 = 没配过。 */
  visionId?: string | null | undefined;
  /**
   * 指定（或取消指定）视觉模型。**不给即不摆这个入口**。
   *
   * 为什么它不跟着主力模型走：看图是另一次外发——把哪张截图发给谁，是用户要点头的事。
   * 替他默认一个端点，等于替他同意了一次他没同意的外发。
   */
  onPickVision?: ((profileId: string | null) => void) | undefined;
}) {
  /**
   * 编辑器当前在改哪一条。`null` 即新增，`undefined` 即没开。
   *
   * 配好之后改不动是实测撞上的：端点填错一个字符、密钥过期、想换模型名——
   * 一条路都没有，用户只能去手改 `config.json`。
   */
  const [editing, setEditing] = useState<ListedModel | null | undefined>(undefined);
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
              setEditing(null);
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
                data-model-current={String(props.currentModelId === profile.id)}
                className={styles.item}
              >
                <div className={styles.itemMain}>
                  <div className={styles.itemName}>
                    {profile.displayName}
                    {props.currentModelId === profile.id ? (
                      <span className={styles.badge} data-model-in-use="true" data-tone="green">
                        使用中
                      </span>
                    ) : null}
                    {props.visionId === profile.id ? (
                      <span className={styles.badge} data-tone="violet">
                        看图用它
                      </span>
                    ) : null}
                  </div>
                  <div className={styles.itemMeta}>
                    <span className={styles.model}>{profile.model}</span>
                    <span className={styles.key} data-tone={profile.apiKeySet ? 'green' : 'amber'}>
                      {profile.apiKeySet ? '已配密钥' : '未配密钥'}
                    </span>
                  </div>
                </div>
                {/*
                 * 操作收成一排图标：它们是**次要动作**。此前两个按钮各占一整行、居中，
                 * 一张卡看起来像两个主操作，而卡片真正要说的是"这个档案是什么"。
                 */}
                <div className={styles.itemActions}>
                  {props.onPickVision === undefined ? null : (
                    <Tooltip
                      title={props.visionId === profile.id ? '取消视觉模型' : '设为视觉模型'}
                    >
                      <Button
                        type="text"
                        size="small"
                        className={styles.iconAction ?? ''}
                        data-model-vision={profile.id}
                        data-vision-current={String(props.visionId === profile.id)}
                        aria-label={props.visionId === profile.id ? '取消视觉模型' : '设为视觉模型'}
                        icon={<Eye size={15} />}
                        onClick={() => {
                          // 点当前那个就是取消：否则用户没有回头路。
                          props.onPickVision?.(props.visionId === profile.id ? null : profile.id);
                        }}
                      />
                    </Tooltip>
                  )}
                  <Tooltip title="修改">
                    <Button
                      type="text"
                      size="small"
                      className={styles.iconAction ?? ''}
                      data-model-edit={profile.id}
                      aria-label="修改"
                      icon={<Pencil size={15} />}
                      onClick={() => {
                        setEditing(profile);
                      }}
                    />
                  </Tooltip>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
      <ModelEditor
        /*
         * **`key` 绑在被编辑的那一条上。**
         *
         * 编辑器的初值走 `useState(initial?.model ?? '')`，那只在首次挂载时生效；
         * 而这个组件一直挂着（`open` 只切换 Modal 的可见性）。不换 key 的话，
         * 点「修改」打开的是一张空白表——初值等于没写。
         */
        key={editing === null || editing === undefined ? 'new' : editing.id}
        open={editing !== undefined}
        {...(editing === null || editing === undefined ? {} : { editing })}
        onClose={() => {
          setEditing(undefined);
        }}
        onSave={(draft) => {
          props.onSaveModel?.(draft);
          setEditing(undefined);
        }}
      />
    </div>
  );
}

/**
 * 一份既有档案对应哪个提供方。按端点反查——档案里没记提供方，而端点是它唯一的凭据。
 * 认不出来就是"自定义"，那也确实是它的处境。
 */
function providerIdOf(profile: ListedModel | undefined): string {
  if (profile === undefined) {
    return DEFAULT_PROVIDER_ID;
  }
  const matched = [...providerGroups()]
    .flatMap((group) => ('options' in group ? group.options : [group]))
    .find((option) => providerOf(String(option.value)).baseUrl === profile.baseUrl);
  return matched === undefined ? 'custom' : String(matched.value);
}

/**
 * 界面**不编辑、但必须原样带回去**的那几项。
 *
 * `ModelProfile` 上有 `fillUsage` / `contextWindow` / `usageScope`，而这张表单只管
 * 提供方、模型名、端点、密钥。`upsertModelProfile` 是整条替换——不带回去，一次
 * "改个密钥"就把用户手配的东西全清了，而屏幕上没有任何区别。
 *
 * `fresh` 恒发 `fillUsage: []`，所以这里要**排在它后面**覆盖掉。
 */
function carriedOver(initial: ListedModel): Record<string, unknown> {
  return {
    ...(initial.fillUsage === undefined ? {} : { fillUsage: initial.fillUsage }),
    ...(initial.contextWindow === undefined ? {} : { contextWindow: initial.contextWindow }),
    ...(initial.usageScope === undefined ? {} : { usageScope: initial.usageScope }),
  };
}

/** 显示名跟着模型名走；模型名没改就保留原来那个（用户可能手改过它）。 */
function displayNameOf(
  fresh: { model: string; displayName: string },
  initial: ListedModel,
): string {
  return fresh.model === initial.model ? initial.displayName : fresh.displayName;
}

function ModelEditor(props: {
  open: boolean;
  /** 在改哪一条。不给即新增。 */
  editing?: ListedModel | undefined;
  onClose: () => void;
  onSave: (draft: Record<string, unknown>) => void;
}) {
  const initial = props.editing;
  const [providerId, setProviderId] = useState(providerIdOf(initial));
  const [model, setModel] = useState(initial?.model ?? '');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState(
    initial?.baseUrl ?? providerOf(DEFAULT_PROVIDER_ID).baseUrl,
  );
  const provider = providerOf(providerId);
  const fresh = profileDraftOf({ providerId, model, apiKey, baseUrl });
  /*
   * **改的时候 id 不动。**
   *
   * `profileDraftOf` 按 provider + 模型名现推 id，而密钥是按 id 存的：让 id 随模型名
   * 变，一次"改个模型名"就变成新增一条 + 旧的成孤儿 + 密钥留在旧 id 上。
   *
   * **密钥留空即不动它**：`apiKey` 给 `undefined` 在 core 那层的语义正是"这次不改
   * 密钥"（`upsertModelProfile` 的注释：清空会让一次改显示名的操作顺手把端点打死）。
   * 所以留空时整个字段不发出去，而不是发一个空串。
   */
  const draft: Record<string, unknown> =
    initial === undefined
      ? fresh
      : {
          ...fresh,
          id: initial.id,
          displayName: displayNameOf(fresh, initial),
          // **界面不认识的字段原样带回去**：`upsertModelProfile` 是整条替换，
          // 漏掉它们就等于一次"改个密钥"把用户手配的补零字段与上下文窗口清空。
          ...carriedOver(initial),
        };
  if (initial !== undefined && apiKey.trim() === '') {
    delete draft.apiKey;
  }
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
          <input type="hidden" data-model-id="true" value={String(draft.id)} readOnly />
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
