import { useEffect, useRef, useState } from 'react';
import { AppModal } from '../../../shared/ui/AppOverlay.js';

import { catalogListingOf, manualCandidate } from '@/features/models/model/model-catalog.js';
import {
  type ListedModel,
  type ListedModelChannel,
  type ModelCatalogListing,
} from '@/platform/host/contracts/model-listings.js';
import { ProviderStep, type ConnectionDraft } from './provider-connection-step.js';
import type { ModelPurposeOption } from '../model/model-purpose-options.js';
import { useLocalProviders } from './use-local-providers.js';
import { ModelPickStep } from './model-pick-step.js';
import type { ProfileDraft } from './model-profile-form.js';
import type { ModelAction } from './model-profile-update.js';
import type { ProviderChoice } from './ProviderSelectionGrid.js';
import { ModelExchangeDialog } from './ModelExchangeDialog.js';
import styles from './model-center.module.css';

/** 这次添加读的是哪个连接。新连接在点「添加」之前不落盘，取消不留痕。 */
type Connection =
  | { readonly kind: 'existing'; readonly channel: ListedModelChannel }
  | { readonly kind: 'new'; readonly draft: ConnectionDraft };

interface ReadState {
  readonly listing?: ModelCatalogListing | undefined;
  readonly loading: boolean;
  readonly error?: string | undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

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
  /** 第 1 步预先选中的服务商（首次引导从网格进来时）。 */
  initialProviderId?: string | undefined;
  /** 插件贡献的来源卡片；选中后交给 `onContributed`，由它们自己的添加流程接手。 */
  contributed?: readonly ProviderChoice[] | undefined;
  onContributed?: ((kind: string) => void) | undefined;
  /** 保存成功后告知新来源，设置页据此选中它。 */
  onSaved?: ((channelId: string) => void) | undefined;
}) {
  const [importing, setImporting] = useState(false);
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
            ...(target.draft.credentialHeader === undefined
              ? {}
              : { credentialHeader: target.draft.credentialHeader }),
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
        protocol: draft.protocol ?? 'openai-compatible',
        baseUrl: draft.baseUrl.trim(),
        auth: draft.auth,
        ...(draft.credentialHeader === undefined
          ? {}
          : { credentialHeader: draft.credentialHeader }),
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
    /*
     * 保存后对默认模型做一次最小生成探测，结论由宿主记为来源的连接状态。
     * 探测结果不拦保存：模型已经写进配置，失败只体现在来源状态上。
     */
    const verifyAfterSave = async (remoteModelId: string | undefined) => {
      const channelId =
        connection.kind === 'existing' ? connection.channel.id : savedChannelId.current;
      if (local !== undefined || channelId === undefined || remoteModelId === undefined) {
        return;
      }
      await props.run('model.channel.verify', { channelId, remoteModelId }).catch(() => undefined);
    };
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
      .then(() => verifyAfterSave(profiles[defaultProfileIndex ?? 0]?.remoteModelId))
      .then(() => {
        const saved =
          connection.kind === 'existing' ? connection.channel.id : savedChannelId.current;
        if (saved !== undefined) {
          props.onSaved?.(saved);
        }
        close();
      })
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
            run={props.run}
            localProviders={localProviders}
            channels={props.channels}
            contributed={props.contributed}
            initialProviderId={props.initialProviderId}
            onContributed={props.onContributed}
            onImportLocal={() => setImporting(true)}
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
      {importing ? (
        <ModelExchangeDialog
          kind="local"
          run={props.run}
          onClose={() => setImporting(false)}
          onImported={close}
        />
      ) : null}
    </AppModal>
  );
}
