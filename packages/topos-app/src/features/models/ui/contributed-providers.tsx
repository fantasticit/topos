import { useEffect, useState } from 'react';
import { ActionButton, EditorDialog, TextField } from '@topos/ui/v6.js';
import type { ContributedProvider } from '../model/contributed-provider.js';
export type { ContributedProvider } from '../model/contributed-provider.js';
import type { ListedModelChannel } from '@/platform/host/contracts/model-listings.js';
import { errorMessage, objectOf, type ModelAction } from '../model/model-management.js';
import { ProviderLogo } from './ProviderLogo.js';
import { ProviderChoices } from './ProviderChoices.js';
import { ProviderEditor } from './provider-editor.js';
import styles from './model-management.module.css';

export interface DetectedProvider {
  readonly kind: string;
  readonly displayName: string;
  readonly baseUrl: string;
}
export function useContributedProviders(run: ModelAction | undefined, visible: boolean) {
  const [providers, setProviders] = useState<readonly ContributedProvider[]>([]);
  const [detected, setDetected] = useState<readonly DetectedProvider[]>([]);
  useEffect(() => {
    if (!run || !visible) {
      return;
    }
    let live = true;
    void run('model.provider.list', {}).then(
      async (raw) => {
        if (!live || !Array.isArray(raw)) {
          return;
        }
        const items = raw as ContributedProvider[];
        setProviders(items);
        const results = await Promise.all(
          items
            .filter((one) => one.local && one.available && one.defaultBaseUrl)
            .map(async (one) => {
              try {
                const result = objectOf(
                  await run('model.provider.probe', {
                    kind: one.kind,
                    baseUrl: one.defaultBaseUrl,
                  }),
                );
                return result.connected === true
                  ? [
                      {
                        kind: one.kind,
                        displayName: one.displayName,
                        baseUrl: String(result.baseUrl),
                      },
                    ]
                  : [];
              } catch {
                return [];
              }
            }),
        );
        if (live) {
          setDetected(results.flat());
        }
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [run, visible]);
  return { providers, detected };
}

export function ProviderAddDialog(props: {
  providers: readonly ContributedProvider[];
  channels: readonly ListedModelChannel[];
  initialKind?: string | undefined;
  initialApi?: string | undefined;
  run: ModelAction;
  onClose(): void;
  onSaved(id: string): void;
}) {
  const { run } = props;
  const [kind, setKind] = useState(props.initialKind ?? '');
  const [api, setApi] = useState(props.initialApi);
  const provider = props.providers.find((one) => one.kind === kind);
  const [baseUrl, setBaseUrl] = useState(provider?.defaultBaseUrl ?? '');
  const [status, setStatus] = useState<'idle' | 'checking' | 'connected' | 'failed'>('idle');
  const [error, setError] = useState('');
  const [probeRevision, setProbeRevision] = useState(0);
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!provider || !baseUrl) {
      return;
    }
    let live = true;
    setStatus('checking');
    void run('model.provider.probe', { kind: provider.kind, baseUrl }).then(
      (raw) => {
        if (live) {
          setStatus(objectOf(raw).connected === true ? 'connected' : 'failed');
        }
      },
      () => {
        if (live) {
          setStatus('failed');
        }
      },
    );
    return () => {
      live = false;
    };
  }, [provider, baseUrl, run, probeRevision]);
  if (api !== undefined) {
    return (
      <ProviderEditor
        key={api}
        initialProviderId={api}
        onBack={() => {
          setApi(undefined);
          setKind('');
        }}
        excludedProviderIds={props.providers.map((one) => one.kind)}
        channels={props.channels}
        onClose={props.onClose}
        onSaved={props.onSaved}
        onSave={(draft) => props.run('model.channel.upsert', draft)}
      />
    );
  }
  return (
    <EditorDialog
      open
      title="添加供应商"
      submitLabel="添加供应商"
      onClose={props.onClose}
      disabled={!provider || !baseUrl.trim() || status !== 'connected'}
      onSubmit={async () => {
        setError('');
        try {
          const result = objectOf(
            await props.run('model.provider.add', { kind, baseUrl, credentials }),
          );
          props.onSaved(String(result.id));
        } catch (cause) {
          setError(errorMessage(cause));
          throw cause;
        }
      }}
    >
      <div className={styles.form}>
        {provider === undefined ? (
          <>
            <p>选择供应商后填写服务地址与凭据。API 密钥仅保存在本机。</p>
            <ProviderChoices
              providers={props.providers}
              onApi={setApi}
              onProvider={(chosenKind) => {
                const chosen = props.providers.find((one) => one.kind === chosenKind);
                setKind(chosenKind);
                setBaseUrl(chosen?.defaultBaseUrl ?? '');
                setCredentials({});
              }}
            />
          </>
        ) : (
          <div className={styles.providerIdentity}>
            <ProviderLogo
              id={provider.kind}
              name={provider.displayName}
              size={24}
              fallback={provider.local ? 'terminal' : 'initial'}
            />
            <strong>{provider.displayName}</strong>
            <ActionButton
              emphasis="tool"
              onClick={() => {
                setKind('');
                setCredentials({});
              }}
            >
              更换
            </ActionButton>
          </div>
        )}
        {provider ? (
          <>
            <TextField
              label="服务地址"
              value={baseUrl}
              onChange={(event) => setBaseUrl(event.target.value)}
            />
            <p role="status">
              {
                {
                  idle: '填写服务地址后检测连接。',
                  checking: '正在检测连接…',
                  connected: '已连接，添加后即可选择已安装模型。',
                  failed: '无法连接，请确认服务已启动并检查地址。',
                }[status]
              }
            </p>
            {status === 'failed' ? (
              <ActionButton onClick={() => setProbeRevision((value) => value + 1)}>
                重新检测
              </ActionButton>
            ) : null}
            {provider.fields?.map((field) => (
              <TextField
                key={field.key}
                label={field.label}
                type={field.secret ? 'password' : 'text'}
                value={credentials[field.key] ?? ''}
                onChange={(event) =>
                  setCredentials({ ...credentials, [field.key]: event.target.value })
                }
              />
            ))}
          </>
        ) : null}
        {error ? (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        ) : null}
      </div>
    </EditorDialog>
  );
}
