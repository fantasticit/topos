import { Alert, Form, Select } from 'antd';
import { Button, Input } from '@topos/ui/controls.js';
import { Search as MagnifyingGlass } from '@topos/ui/icons.js';
import { useEffect, useRef, useState } from 'react';
import { AppModal } from '../../../shared/ui/AppOverlay.js';

import { catalogListingOf, manualCandidate } from '@/features/models/model/model-catalog.js';
import {
  type ListedModel,
  type ListedModelChannel,
  type ModelCatalogListing,
} from '@/platform/host/contracts/model-listings.js';
import { libraryEndpointLabel } from '../model/model-library.js';
import {
  authOfProvider,
  baseUrlProblemOf,
  presetProviders,
  providerOf,
  providerShortName,
  type ModelProvider,
} from '../model/model-providers.js';
import type { ModelPurposeOption } from '../model/model-purpose-options.js';
import { uniqueAlias } from './model-candidate-draft.js';
import { useLocalProviders } from './use-local-providers.js';
import { ModelPickStep } from './model-pick-step.js';
import type { ProfileDraft } from './model-profile-form.js';
import type { ModelAction } from './model-profile-update.js';
import styles from './model-center.module.css';

/** 这次添加读的是哪个连接。新连接在点「添加」之前不落盘，取消不留痕。 */
type Connection =
  | { readonly kind: 'existing'; readonly channel: ListedModelChannel }
  | { readonly kind: 'new'; readonly draft: ConnectionDraft };

interface ConnectionDraft {
  readonly protocol?: 'local-client';
  readonly displayName: string;
  readonly providerId: string;
  readonly baseUrl: string;
  readonly auth: 'bearer' | 'none';
  readonly apiKey: string;
}

interface ReadState {
  readonly listing?: ModelCatalogListing | undefined;
  readonly loading: boolean;
  readonly error?: string | undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const CUSTOM_ID = 'custom';

export function ModelAddDialog(props: {
  /** 直接读这个已有连接，跳过第 1 步。 */
  channel?: ListedModelChannel | undefined;
  channels: readonly ListedModelChannel[];
  models: readonly ListedModel[];
  currentModelId: string | null;
  purposeOptions: readonly ModelPurposeOption[];
  run: ModelAction;
  onClose: () => void;
  onReadFailed: (channelId: string, message: string) => void;
  onReadSucceeded: (channelId: string) => void;
}) {
  const localProviders = useLocalProviders(props.run, props.channel === undefined);
  const [connection, setConnection] = useState<Connection | undefined>(() =>
    props.channel === undefined ? undefined : { kind: 'existing', channel: props.channel },
  );
  const [read, setRead] = useState<ReadState>({ loading: false });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const request = useRef(0);
  /* 第一次写完连接就记下，模型那一步失败后重试不会再建一个同名连接。 */
  const savedChannelId = useRef<string | undefined>(undefined);

  const resolveManual = async (target: Connection, id: string) => {
    const raw = await props.run('model.catalog.resolve', {
      ids: [id],
      ...(target.kind === 'existing'
        ? { channelId: target.channel.id }
        : { baseUrl: target.draft.baseUrl.trim(), providerId: target.draft.providerId }),
    });
    return catalogListingOf(raw).entries[0] ?? manualCandidate(id);
  };

  const readFrom = (target: Connection) => {
    const ticket = request.current + 1;
    request.current = ticket;
    setConnection(target);
    setRead({ loading: true });
    const call =
      target.kind === 'existing'
        ? props.run('model.catalog.list', { channelId: target.channel.id })
        : props.run('model.catalog.probe', {
            protocol: target.draft.protocol,
            baseUrl: target.draft.baseUrl.trim(),
            auth: target.draft.auth,
            providerId: target.draft.providerId,
            ...(target.draft.apiKey.trim() === '' ? {} : { apiKey: target.draft.apiKey.trim() }),
          });
    void call.then(
      (raw) => {
        if (request.current !== ticket) {
          return;
        }
        const listing = catalogListingOf(raw);
        setRead({ listing, loading: false });
        if (target.kind === 'existing') {
          if (listing.degraded === undefined) {
            props.onReadSucceeded(target.channel.id);
          } else {
            props.onReadFailed(target.channel.id, listing.degraded);
          }
        }
      },
      (error: unknown) => {
        if (request.current !== ticket) {
          return;
        }
        setRead({ loading: false, error: messageOf(error) });
        if (target.kind === 'existing') {
          props.onReadFailed(target.channel.id, messageOf(error));
        }
      },
    );
  };
  useEffect(() => {
    if (props.channel !== undefined) {
      readFrom({ kind: 'existing', channel: props.channel });
    }
    // 只在打开时读一次；重试走 `onRetry`。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const close = () => {
    request.current += 1;
    props.onClose();
  };
  const back = () => {
    request.current += 1;
    setConnection(undefined);
    setRead({ loading: false });
    setSaveError('');
  };
  const channelIdFor = async (target: Connection): Promise<string> => {
    if (target.kind === 'existing') {
      return target.channel.id;
    }
    if (savedChannelId.current === undefined) {
      const { draft } = target;
      const result = (await props.run('model.channel.upsert', {
        displayName: draft.displayName.trim(),
        providerId: draft.providerId,
        protocol: 'openai-compatible',
        baseUrl: draft.baseUrl.trim(),
        auth: draft.auth,
        ...(draft.apiKey.trim() === '' ? {} : { apiKey: draft.apiKey.trim() }),
      })) as { id?: unknown };
      if (typeof result?.id !== 'string') {
        throw new Error('后台服务未返回连接标识，请重试。');
      }
      savedChannelId.current = result.id;
    }
    return savedChannelId.current;
  };
  const save = (profiles: readonly ProfileDraft[], defaultProfileIndex?: number) => {
    if (connection === undefined) {
      return;
    }
    setSaving(true);
    setSaveError('');
    const local =
      connection.kind === 'new' && connection.draft.protocol === 'local-client'
        ? connection.draft
        : undefined;
    void (local === undefined ? channelIdFor(connection) : Promise.resolve(''))
      .then((channelId) =>
        props.run('model.profile.create-many', {
          profiles: profiles.map((profile) => ({ ...profile, channelId })),
          ...(local === undefined
            ? {}
            : {
                localChannel: {
                  displayName: local.displayName,
                  providerId: local.providerId,
                  protocol: local.protocol,
                  baseUrl: local.baseUrl,
                  auth: local.auth,
                },
              }),
          ...(defaultProfileIndex === undefined ? {} : { defaultProfileIndex }),
        }),
      )
      .then(close)
      .catch((error: unknown) => setSaveError(messageOf(error)))
      .finally(() => setSaving(false));
  };

  const current = props.models.find((model) => model.id === props.currentModelId);
  const channelId = connection?.kind === 'existing' ? connection.channel.id : '';
  return (
    <AppModal
      open
      width={760}
      footer={null}
      styles={{ body: { display: 'flex', flexDirection: 'column', overflow: 'hidden' } }}
      title={
        <div>
          <div>添加模型</div>
          <div className={styles.steps}>
            <span data-active={String(connection === undefined)}>1 连接提供商</span>
            <span aria-hidden="true"> · </span>
            <span data-active={String(connection !== undefined)}>2 选择模型</span>
          </div>
        </div>
      }
      closable={{ disabled: saving }}
      keyboard={!saving}
      mask={{ closable: !saving }}
      {...(saving ? {} : { onCancel: close })}
    >
      <div
        className={styles.wizard}
        data-model-add-dialog="true"
        data-model-add-step={connection === undefined ? '1' : '2'}
      >
        {connection === undefined ? (
          <ProviderStep
            localProviders={localProviders}
            channels={props.channels}
            onCancel={close}
            onExisting={(channel) => readFrom({ kind: 'existing', channel })}
            onConnect={(draft) => readFrom({ kind: 'new', draft })}
          />
        ) : (
          <ModelPickStep
            channelId={channelId}
            sourceLabel={
              connection.kind === 'existing'
                ? connection.channel.displayName
                : connection.draft.displayName
            }
            listing={read.listing}
            loading={read.loading}
            error={read.error}
            currentModelName={current?.displayName}
            requiresDefault={current === undefined}
            existingAliases={props.models
              .filter((model) => model.channelId === channelId)
              .map((model) => model.displayName.trim())}
            existingModelIds={props.models
              .filter((model) => model.channelId === channelId)
              .map((model) => model.remoteModelId)}
            catalogOnly={
              (connection.kind === 'existing' ? connection.channel : connection.draft).protocol ===
              'local-client'
            }
            purposeOptions={props.purposeOptions}
            saveError={saveError}
            saving={saving}
            canGoBack={props.channel === undefined}
            onBack={back}
            onCancel={close}
            onRetry={() => readFrom(connection)}
            onResolve={(id) => resolveManual(connection, id)}
            onSave={save}
          />
        )}
      </div>
    </AppModal>
  );
}

function ProviderStep(props: {
  localProviders: readonly ModelProvider[];
  channels: readonly ListedModelChannel[];
  onCancel: () => void;
  onExisting: (channel: ListedModelChannel) => void;
  onConnect: (draft: ConnectionDraft) => void;
}) {
  const presets = [...props.localProviders, ...presetProviders()];
  const [query, setQuery] = useState('');
  const [providerId, setProviderId] = useState(presets.find((one) => one.id === 'deepseek')?.id);
  const [custom, setCustom] = useState(false);
  const [editingUrl, setEditingUrl] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [auth, setAuth] = useState<'bearer' | 'none'>('bearer');
  const [apiKey, setApiKey] = useState('');

  const provider = selectedProvider(custom ? CUSTOM_ID : providerId, presets);
  const needle = query.trim().toLocaleLowerCase();
  const visible = presets.filter((one) => one.name.toLocaleLowerCase().includes(needle));
  const connectedOf = (one: ModelProvider) =>
    props.channels.find(
      (channel) =>
        channel.providerId === one.id &&
        (channel.protocol === 'local-client') === (one.local === true),
    );
  const pick = (one: ModelProvider) => {
    const channel = connectedOf(one);
    if (channel !== undefined) {
      props.onExisting(channel);
      return;
    }
    setCustom(false);
    setProviderId(one.id);
    setBaseUrl(one.baseUrl);
    setEditingUrl(false);
    setAuth(authOfProvider(one.id));
  };
  const local = provider.local === true;
  const effectiveUrl = custom || editingUrl ? baseUrl : provider.baseUrl;
  const effectiveAuth = connectionAuth(custom, auth, provider);
  const takenNames = new Set(props.channels.map((channel) => channel.displayName.trim()));
  const baseName = custom ? displayName.trim() : providerShortName(provider);
  const name = local ? uniqueAlias(baseName, takenNames) : baseName;
  const duplicate = takenNames.has(name);
  const problem = baseUrlProblemOf(effectiveUrl);
  const showProblem = effectiveUrl !== '' ? problem : undefined;
  const keyMissing = effectiveAuth === 'bearer' && apiKey.trim() === '';
  const ready = name !== '' && !duplicate && (local || problem === undefined) && !keyMissing;
  return (
    <>
      <div className={styles.dialogBody}>
        <Input
          aria-label="搜索提供商"
          data-model-provider-search="true"
          prefix={<MagnifyingGlass size={14} aria-hidden="true" />}
          placeholder="搜索提供商"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className={styles.providers} role="group" aria-label="提供商">
          {visible.map((one) => {
            const connected = connectedOf(one) !== undefined;
            return (
              <Button
                key={one.id}
                className={styles.providerCard ?? ''}
                aria-pressed={!custom && one.id === providerId}
                data-model-provider={one.id}
                onClick={() => pick(one)}
              >
                <span className={styles.providerCardBody}>
                  <strong>{providerShortName(one)}</strong>
                  <small>{connected ? '已连接' : one.note}</small>
                </span>
              </Button>
            );
          })}
        </div>
        {visible.length === 0 ? <p className={styles.hint}>没有匹配的提供商。</p> : null}
        <div>
          <Button
            size="small"
            aria-pressed={custom}
            data-model-provider={CUSTOM_ID}
            onClick={() => {
              setCustom(true);
              setBaseUrl('');
            }}
          >
            连接其他 OpenAI 兼容服务（中转站、自建网关）
          </Button>
        </div>
        {local ? (
          <p className={styles.hint}>{provider.description}</p>
        ) : (
          <Form layout="vertical" className={styles.connectForm ?? ''}>
            {custom ? (
              <>
                <Form.Item
                  className={styles.connectItem ?? ''}
                  label="提供商名称"
                  required
                  {...(duplicate
                    ? { validateStatus: 'error' as const, help: '已有同名提供商，请换一个名称。' }
                    : {})}
                >
                  <Input
                    data-model-channel-name="true"
                    value={displayName}
                    onChange={(event) => setDisplayName(event.target.value)}
                  />
                </Form.Item>
                <Form.Item className={styles.connectItem ?? ''} label="认证方式">
                  <Select
                    aria-label="认证方式"
                    value={auth}
                    options={[
                      { value: 'bearer', label: 'API 密钥' },
                      { value: 'none', label: '无需认证' },
                    ]}
                    onChange={setAuth}
                  />
                </Form.Item>
              </>
            ) : null}
            {custom || editingUrl ? (
              <Form.Item
                className={styles.connectItem ?? ''}
                label="服务地址"
                required
                {...(showProblem ? { validateStatus: 'error' as const, help: problem } : {})}
              >
                <Input
                  data-model-channel-base-url="true"
                  value={baseUrl}
                  placeholder="https://127.0.0.1:8080/v1"
                  onChange={(event) => setBaseUrl(event.target.value)}
                />
              </Form.Item>
            ) : null}
            <ConnectionCredentials
              auth={effectiveAuth}
              apiKey={apiKey}
              onApiKey={setApiKey}
              endpoint={custom || editingUrl ? undefined : provider.baseUrl}
              onEdit={() => {
                setBaseUrl(provider.baseUrl);
                setEditingUrl(true);
              }}
            />
          </Form>
        )}
        {duplicate && !custom ? (
          <Alert
            type="warning"
            showIcon
            title={`已有名为「${name}」的提供商。请在「提供商」页签修改其连接，或连接其他服务。`}
          />
        ) : null}
      </div>
      <div className={styles.dialogFooter}>
        <span className={styles.footerNote} />
        <Button data-model-dialog-cancel="true" onClick={props.onCancel}>
          取消
        </Button>
        <Button
          type="primary"
          disabled={!ready}
          data-model-connect="true"
          onClick={() =>
            props.onConnect({
              ...(local ? { protocol: 'local-client' as const } : {}),
              displayName: name,
              providerId: provider.id,
              baseUrl: effectiveUrl,
              auth: effectiveAuth,
              apiKey: local ? '' : apiKey,
            })
          }
        >
          连接并读取模型
        </Button>
      </div>
    </>
  );
}

function ConnectionCredentials(props: {
  auth: 'bearer' | 'none';
  apiKey: string;
  endpoint: string | undefined;
  onApiKey: (key: string) => void;
  onEdit: () => void;
}) {
  return (
    <>
      {props.auth === 'bearer' ? (
        <Form.Item className={styles.connectItem ?? ''} label="API 密钥" required>
          <Input.Password
            data-model-api-key="true"
            autoComplete="new-password"
            value={props.apiKey}
            onChange={(event) => props.onApiKey(event.target.value)}
          />
        </Form.Item>
      ) : null}
      <div className={styles.fieldHint}>
        <span>密钥只保存在本机。</span>
        {props.endpoint === undefined ? null : (
          <>
            <span>
              服务地址 <span className={styles.mono}>{props.endpoint}</span>
            </span>
            <Button
              type="link"
              size="small"
              data-model-url-edit="true"
              aria-label={`修改服务地址 ${libraryEndpointLabel(props.endpoint)}`}
              onClick={props.onEdit}
            >
              修改
            </Button>
          </>
        )}
      </div>
    </>
  );
}

function selectedProvider(
  id: string | undefined,
  presets: readonly ModelProvider[],
): ModelProvider {
  return presets.find((provider) => provider.id === id) ?? providerOf(id ?? CUSTOM_ID);
}

function connectionAuth(custom: boolean, auth: 'bearer' | 'none', provider: ModelProvider) {
  if (custom) {
    return auth;
  }
  return provider.local === true ? 'none' : authOfProvider(provider.id);
}
