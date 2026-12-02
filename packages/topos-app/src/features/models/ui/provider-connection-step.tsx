import { Alert, Form, Select } from 'antd';
import { Button, Input } from '@topos/ui/controls.js';
import { Search as MagnifyingGlass } from '@topos/ui/icons.js';
import { useState } from 'react';
import type { ListedModelChannel } from '@/platform/host/contracts/model-listings.js';
import { libraryEndpointLabel } from '../model/model-library.js';
import {
  authOfProvider,
  baseUrlProblemOf,
  presetProviders,
  providerOf,
  providerShortName,
  type ModelProvider,
} from '../model/model-providers.js';
import { uniqueAlias } from './model-candidate-draft.js';
import { ProviderConnectionChoices } from './ProviderConnectionChoices.js';
import styles from './model-center.module.css';
const CUSTOM_ID = 'custom';
export interface ConnectionDraft {
  readonly protocol?: 'local-client';
  readonly displayName: string;
  readonly providerId: string;
  readonly baseUrl: string;
  readonly auth: 'bearer' | 'none';
  readonly apiKey: string;
}

export function ProviderStep(props: {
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
  const selected = custom || providerId !== undefined;
  const ready =
    selected && name !== '' && !duplicate && (local || problem === undefined) && !keyMissing;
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
        <ProviderConnectionChoices
          providers={presets}
          query={query}
          selectedId={custom ? CUSTOM_ID : providerId}
          connected={(one) => connectedOf(one) !== undefined}
          onSelect={(id) => {
            setApiKey('');
            if (id === CUSTOM_ID) {
              setCustom(true);
              setBaseUrl('');
              setDisplayName('');
              setAuth('bearer');
              setEditingUrl(false);
            } else {
              pick(presets.find((one) => one.id === id)!);
            }
          }}
          onChange={() => {
            setProviderId(undefined);
            setCustom(false);
            setApiKey('');
          }}
        />
        {selected ? (
          <>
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
                        ? {
                            validateStatus: 'error' as const,
                            help: '已有同名提供商，请换一个名称。',
                          }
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
          </>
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
