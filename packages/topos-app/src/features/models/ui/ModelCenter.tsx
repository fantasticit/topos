import { normalizedBaseUrl } from '@/features/models/model/model-channel-url.js';
import { Alert, Button, Collapse, Form, Input, Select } from 'antd';
import { Plus } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { AppModal, confirmOverlay } from '../../../shared/ui/AppOverlay.js';

import {
  type ListedModel,
  type ListedModelChannel,
} from '@/platform/host/contracts/model-listings.js';
import { EmptyState } from '../../../shared/ui/EmptyState.js';
import { useDefaultModelSelection } from '../application/use-default-model-selection.js';
import {
  DEFAULT_PROVIDER_ID,
  baseUrlProblemOf,
  providerGroups,
  providerOf,
} from '../model/model-providers.js';
import { ModelCatalogPicker, catalogEntriesOf, type CatalogEntry } from './model-catalog-picker.js';
import {
  ChannelActions,
  ChannelSummary,
  ProfileList,
  ReferenceImpact,
  aliasesOf,
  messageOf,
} from './model-center-view.js';
import styles from './model-center.module.css';
import { ModelProfileEditor, type ProfileEditorTarget } from './model-profile-editor.js';
import type { ProfileDraft } from './model-profile-form.js';

type ModelAction = (method: string, params: Record<string, unknown>) => Promise<unknown>;

interface CatalogState {
  readonly channelId: string;
  readonly entries: readonly CatalogEntry[];
  readonly loading: boolean;
  readonly error?: string | undefined;
}

/** 这次编辑对着什么。形状与它的理由都在 `model-profile-editor.ts` 上。 */
type ProfileEditorState = ProfileEditorTarget;

export function ModelCenter(props: {
  models: readonly ListedModel[];
  channels: readonly ListedModelChannel[];
  currentModelId?: string | null | undefined;
  onModelAction?: ModelAction | undefined;
}) {
  const addButton = useRef<HTMLButtonElement>(null);
  const [editingChannel, setEditingChannel] = useState<ListedModelChannel | null>();
  const [catalog, setCatalog] = useState<CatalogState>();
  const [profileEditor, setProfileEditor] = useState<ProfileEditorState>();
  const catalogRequest = useRef(0);
  const currentModelId = props.currentModelId ?? null;
  const defaultSelection = useDefaultModelSelection(props.onModelAction);
  const run = async (method: string, params: Record<string, unknown>) => {
    if (props.onModelAction === undefined) {
      throw new Error('后台服务未连接，无法修改模型配置。');
    }
    return props.onModelAction(method, params);
  };
  const sync = (channelId: string) => {
    const request = catalogRequest.current + 1;
    catalogRequest.current = request;
    setCatalog({ channelId, entries: [], loading: true });
    void run('model.catalog.list', { channelId }).then(
      (raw) => {
        if (catalogRequest.current === request) {
          setCatalog({ channelId, entries: catalogEntriesOf(raw), loading: false });
        }
      },
      (error: unknown) => {
        if (catalogRequest.current === request) {
          setCatalog({ channelId, entries: [], loading: false, error: messageOf(error) });
        }
      },
    );
  };
  const closeCatalog = () => {
    catalogRequest.current += 1;
    setCatalog(undefined);
    addButton.current?.focus();
  };
  const removeProfile = (profile: ListedModel) => {
    confirmOverlay({
      title: `删除模型配置“${profile.displayName}”？`,
      content: <ReferenceImpact references={profile.references} />,
      okText: '删除配置',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () => run('model.profile.remove', { profileId: profile.id }),
    });
  };
  const removeChannel = (channel: ListedModelChannel) => {
    const affected = props.models.filter((model) => model.channelId === channel.id);
    const references = [...new Set(affected.flatMap((model) => model.references))];
    confirmOverlay({
      title: `删除渠道“${channel.displayName}”？`,
      content: (
        <>
          <p>该操作会同时删除 {affected.length} 个模型配置及渠道密钥。</p>
          <ReferenceImpact references={references} />
        </>
      ),
      okText: '删除渠道',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () => run('model.channel.remove', { channelId: channel.id }),
    });
  };
  return (
    <div data-model-center="true" className={styles.center}>
      <header className={styles.pageHead}>
        <div>
          <h3 className={styles.heading}>模型渠道</h3>
          <p className={styles.hint}>
            渠道保存共享端点和密钥；每个远端模型可建立多份独立参数配置。
          </p>
        </div>
        <Button
          ref={addButton}
          type="primary"
          icon={<Plus size={14} />}
          data-model-channel-add="true"
          disabled={props.onModelAction === undefined}
          onClick={() => setEditingChannel(null)}
        >
          添加渠道
        </Button>
      </header>
      {props.channels.length === 0 ? (
        <EmptyState
          compact
          title="还没有模型渠道"
          description="添加 OpenAI 兼容渠道后，可同步目录或手动添加模型。"
        />
      ) : (
        <Collapse
          className={styles.channels ?? ''}
          items={props.channels.map((channel) => ({
            key: channel.id,
            label: (
              <div className={styles.channelHeader} data-model-channel={channel.id}>
                <ChannelSummary
                  channel={channel}
                  count={props.models.filter((model) => model.channelId === channel.id).length}
                />
                <ChannelActions
                  channel={channel}
                  disabled={props.onModelAction === undefined}
                  syncing={catalog?.channelId === channel.id && catalog.loading}
                  onSync={() => sync(channel.id)}
                  onEdit={() => setEditingChannel(channel)}
                  onRemove={() => removeChannel(channel)}
                />
              </div>
            ),
            children: (
              <ProfileList
                models={props.models.filter((model) => model.channelId === channel.id)}
                currentModelId={currentModelId}
                selection={defaultSelection}
                onEdit={(model) => setProfileEditor({ mode: 'edit', model })}
                onCopy={(model) => setProfileEditor({ mode: 'copy', model })}
                onRemove={removeProfile}
              />
            ),
          }))}
        />
      )}
      <ChannelEditor
        key={editingChannel?.id ?? 'new'}
        open={editingChannel !== undefined}
        channels={props.channels}
        editing={editingChannel ?? undefined}
        onClose={() => setEditingChannel(undefined)}
        onSaved={(channelId) => {
          setEditingChannel(undefined);
          sync(channelId);
        }}
        onSave={(draft) => run('model.channel.upsert', draft)}
      />
      {catalog === undefined ? null : (
        <ModelCatalogPicker
          open
          channelId={catalog.channelId}
          entries={catalog.entries}
          catalogLoading={catalog.loading}
          {...(catalog.error === undefined ? {} : { catalogError: catalog.error })}
          currentModelId={currentModelId}
          existingAliases={aliasesOf(props.models, catalog.channelId)}
          onRetry={() => sync(catalog.channelId)}
          onClose={() => {
            closeCatalog();
          }}
          onSave={async (profiles, defaultProfileIndex) => {
            await run('model.profile.create-many', {
              profiles,
              ...(defaultProfileIndex === undefined ? {} : { defaultProfileIndex }),
            });
            closeCatalog();
          }}
        />
      )}
      {profileEditor === undefined ? null : (
        <ModelProfileEditor
          open
          target={profileEditor}
          currentModelId={currentModelId}
          unavailableAliases={aliasesOf(
            props.models,
            profileEditor.model.channelId,
            profileEditor.mode === 'edit' ? profileEditor.model.id : undefined,
          )}
          onClose={() => setProfileEditor(undefined)}
          onSave={async (draft, setAsDefault) => {
            if (profileEditor.mode === 'copy') {
              await run('model.profile.create-many', {
                profiles: [draft],
                ...(setAsDefault ? { defaultProfileIndex: 0 } : {}),
              });
            } else {
              const saved = await updateProfile(run, profileEditor.model, draft);
              if (!saved) {
                return;
              }
            }
            setProfileEditor(undefined);
          }}
        />
      )}
    </div>
  );
}

function ChannelEditor(props: {
  open: boolean;
  channels: readonly ListedModelChannel[];
  editing?: ListedModelChannel | undefined;
  onClose: () => void;
  onSaved: (channelId: string) => void;
  onSave: (draft: Record<string, unknown>) => Promise<unknown>;
}) {
  const initialProvider = providerIdFor(props.editing);
  const [providerId, setProviderId] = useState(initialProvider);
  const provider = providerOf(providerId);
  const [displayName, setDisplayName] = useState(
    props.editing?.displayName ?? provider.name.split(' / ')[0] ?? '',
  );
  const [baseUrl, setBaseUrl] = useState(props.editing?.baseUrl ?? provider.baseUrl);
  const [auth, setAuth] = useState<'bearer' | 'none'>(
    props.editing?.auth ?? (providerId === 'ollama' ? 'none' : 'bearer'),
  );
  const [apiKey, setApiKey] = useState('');
  const [clearApiKey, setClearApiKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  useEffect(() => {
    if (!props.open) {
      return;
    }
    const nextProviderId = providerIdFor(props.editing);
    const nextProvider = providerOf(nextProviderId);
    setProviderId(nextProviderId);
    setDisplayName(props.editing?.displayName ?? nextProvider.name.split(' / ')[0] ?? '');
    setBaseUrl(props.editing?.baseUrl ?? nextProvider.baseUrl);
    setAuth(props.editing?.auth ?? (nextProviderId === 'ollama' ? 'none' : 'bearer'));
    setApiKey('');
    setClearApiKey(false);
    setBusy(false);
    setSaveError('');
  }, [props.editing, props.open]);
  const duplicate = props.channels.some(
    (channel) =>
      channel.id !== props.editing?.id && channel.displayName.trim() === displayName.trim(),
  );
  const problem = baseUrlProblemOf(baseUrl);
  const credentialBoundaryChanged =
    props.editing !== undefined &&
    (providerIdFor(props.editing) !== providerId ||
      normalizedBaseUrl(props.editing.baseUrl) !== normalizedBaseUrl(baseUrl) ||
      props.editing.auth !== auth);
  const credentialConfirmationRequired =
    props.editing?.apiKeySet === true &&
    credentialBoundaryChanged &&
    apiKey.trim() === '' &&
    !clearApiKey;
  const ready =
    displayName.trim() !== '' &&
    problem === undefined &&
    !duplicate &&
    !credentialConfirmationRequired;
  return (
    <AppModal
      open={props.open}
      title={props.editing === undefined ? '添加模型渠道' : '修改模型渠道'}
      onCancel={props.onClose}
      footer={[
        <Button key="cancel" onClick={props.onClose}>
          取消
        </Button>,
        <Button
          key="save"
          type="primary"
          data-model-channel-save="true"
          loading={busy}
          disabled={busy || !ready}
          onClick={() => {
            setBusy(true);
            setSaveError('');
            void props
              .onSave({
                ...(props.editing === undefined ? {} : { id: props.editing.id }),
                displayName: displayName.trim(),
                providerId,
                protocol: 'openai-compatible',
                baseUrl: baseUrl.trim(),
                auth,
                ...(apiKey.trim() === '' ? {} : { apiKey: apiKey.trim() }),
                ...(clearApiKey ? { clearApiKey: true } : {}),
              })
              .then((result) => {
                const id =
                  typeof result === 'object' &&
                  result !== null &&
                  typeof (result as { id?: unknown }).id === 'string'
                    ? String((result as { id: string }).id)
                    : props.editing?.id;
                if (id !== undefined) {
                  props.onSaved(id);
                }
              })
              .catch((error: unknown) => setSaveError(messageOf(error)))
              .finally(() => setBusy(false));
          }}
        >
          保存并同步
        </Button>,
      ]}
    >
      {saveError === '' ? null : (
        <Alert
          type="error"
          showIcon
          title="无法保存模型渠道"
          description={saveError}
          data-model-channel-save-error="true"
        />
      )}
      <Form layout="vertical">
        <Form.Item label="提供商">
          <Select
            value={providerId}
            options={[...providerGroups()]}
            onChange={(next) => {
              setProviderId(next);
              if (props.editing === undefined) {
                const selected = providerOf(next);
                setDisplayName(selected.name.split(' / ')[0] ?? selected.name);
                setBaseUrl(selected.baseUrl);
                setAuth(next === 'ollama' ? 'none' : 'bearer');
              }
            }}
          />
        </Form.Item>
        <Form.Item
          label="渠道名称"
          required
          {...(duplicate
            ? { validateStatus: 'error' as const, help: '渠道名称必须全局唯一。' }
            : {})}
        >
          <Input
            data-model-channel-name="true"
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
          />
        </Form.Item>
        <Form.Item
          label="端点"
          required
          {...(problem === undefined ? {} : { validateStatus: 'error' as const, help: problem })}
        >
          <Input
            data-model-channel-base-url="true"
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value)}
          />
        </Form.Item>
        <Form.Item label="认证方式">
          <Select
            value={auth}
            options={[
              { value: 'bearer', label: 'Bearer API Key' },
              { value: 'none', label: '无需认证' },
            ]}
            onChange={setAuth}
          />
        </Form.Item>
        {auth === 'bearer' || props.editing?.apiKeySet === true ? (
          <Form.Item
            label={auth === 'bearer' ? 'API Key' : '已保存的 API Key'}
            {...(credentialConfirmationRequired
              ? {
                  validateStatus: 'error' as const,
                  help:
                    auth === 'bearer'
                      ? '连接信息已变更，请重新填写 API Key，或明确清除已保存的密钥。'
                      : '认证方式已变更，请明确清除已保存的密钥。',
                }
              : {
                  extra: props.editing === undefined ? undefined : '留空会保留已保存的密钥。',
                })}
          >
            {auth === 'bearer' ? (
              <Input.Password
                value={apiKey}
                disabled={clearApiKey}
                onChange={(event) => setApiKey(event.target.value)}
              />
            ) : null}
            <Button
              data-model-channel-clear-key="true"
              type="link"
              danger
              disabled={!props.editing?.apiKeySet}
              onClick={() => {
                setClearApiKey((value) => !value);
                setApiKey('');
              }}
            >
              {clearApiKey ? '取消清除密钥' : '清除已保存密钥'}
            </Button>
          </Form.Item>
        ) : null}
      </Form>
    </AppModal>
  );
}

function providerIdFor(channel: ListedModelChannel | undefined): string {
  return channel === undefined ? DEFAULT_PROVIDER_ID : (channel.providerId ?? 'custom');
}
async function updateProfile(
  run: ModelAction,
  initial: ListedModel,
  draft: ProfileDraft,
): Promise<boolean> {
  try {
    await run('model.profile.update', { id: initial.id, ...draft });
    return true;
  } catch (error: unknown) {
    const references = incompatibleReferencesOf(error);
    if (references === undefined) {
      throw error;
    }
    return confirmReferenceCleanup(run, initial.id, draft, references);
  }
}

function incompatibleReferencesOf(error: unknown): readonly string[] | undefined {
  const data = (error as { data?: unknown } | null)?.data;
  if (typeof data !== 'object' || data === null) {
    return undefined;
  }
  const details = data as { code?: unknown; references?: unknown };
  return details.code === 'MODEL_REFERENCES_INCOMPATIBLE' &&
    Array.isArray(details.references) &&
    details.references.every((reference) => typeof reference === 'string')
    ? details.references
    : undefined;
}

async function confirmReferenceCleanup(
  run: ModelAction,
  id: string,
  draft: ProfileDraft,
  initialReferences: readonly string[],
): Promise<boolean> {
  return new Promise<boolean>((resolve, reject) => {
    let references = initialReferences;
    const confirmation = confirmOverlay({
      title: '确认修改模型分类？',
      content: <ReferenceImpact references={references} />,
      okText: '保存并解除不兼容引用',
      cancelText: '取消',
      onOk: async () => {
        try {
          await run('model.profile.update', {
            id,
            ...draft,
            confirmedIncompatibleReferences: references,
          });
          resolve(true);
        } catch (error: unknown) {
          const latest = incompatibleReferencesOf(error);
          if (latest !== undefined) {
            references = latest;
            confirmation.update({ content: <ReferenceImpact references={references} /> });
          } else {
            reject(error);
          }
          throw error;
        }
      },
      onCancel: () => resolve(false),
    });
  });
}
