import { Alert, Form, Select } from 'antd';
import { Button, Input } from '@topos/ui/controls.js';
import { Search as MagnifyingGlass } from '@topos/ui/icons.js';
import { useState } from 'react';
import type { ListedModelChannel } from '@/platform/host/contracts/model-listings.js';
import { libraryEndpointLabel } from '../model/model-library.js';
import {
  authOfProvider,
  baseUrlProblemOf,
  byLocalReadiness,
  presetProviders,
  providerOf,
  providerShortName,
  type ModelProvider,
} from '../model/model-providers.js';
import { uniqueAlias } from './model-candidate-draft.js';
import { ProviderConnectionChoices } from './ProviderConnectionChoices.js';
import type { ProviderChoice } from './ProviderSelectionGrid.js';
import {
  ApiKeyLink,
  VerifyFeedback,
  useConnectionVerify,
  type Suggestion,
  type VerifyTarget,
} from './connection-verify.js';
import type { ModelAction } from './model-profile-update.js';
import styles from './model-center.module.css';
const CUSTOM_ID = 'custom';
export interface ConnectionDraft {
  readonly protocol?: 'local-client' | 'anthropic-messages';
  readonly credentialHeader?: 'authorization' | undefined;
  readonly displayName: string;
  readonly providerId: string;
  readonly baseUrl: string;
  readonly auth: 'bearer' | 'none';
  readonly apiKey: string;
}

export function ProviderStep(props: {
  run: ModelAction;
  localProviders: readonly ModelProvider[];
  channels: readonly ListedModelChannel[];
  /** 插件贡献的来源：选中后交给它们自己的添加流程。 */
  contributed?: readonly ProviderChoice[] | undefined;
  initialProviderId?: string | undefined;
  onContributed?: ((kind: string) => void) | undefined;
  onImportLocal?: (() => void) | undefined;
  onCancel: () => void;
  onExisting: (channel: ListedModelChannel) => void;
  onConnect: (draft: ConnectionDraft) => void;
}) {
  /* 与插件来源同 id 的内置预设由插件接管，不出两张卡。 */
  const presets = [...byLocalReadiness(props.localProviders), ...presetProviders()].filter(
    (one) => !props.contributed?.some((choice) => choice.id === one.id),
  );
  const [query, setQuery] = useState('');
  const [providerId, setProviderId] = useState<string | undefined>(
    props.initialProviderId ?? 'deepseek',
  );
  const [custom, setCustom] = useState(props.initialProviderId === CUSTOM_ID);
  const [editingUrl, setEditingUrl] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [customProtocol, setCustomProtocol] = useState<'anthropic-messages'>();
  const [auth, setAuth] = useState<'bearer' | 'none'>('bearer');
  const [apiKey, setApiKey] = useState('');

  const provider = selectedProvider(custom ? CUSTOM_ID : providerId, presets);
  const derived = deriveConnection({
    provider,
    custom,
    editingUrl,
    baseUrl,
    displayName,
    customProtocol,
    auth,
    apiKey,
    channels: props.channels,
  });
  const { local, draft, name, duplicate, problem } = derived;
  const effectiveUrl = draft.baseUrl;
  const effectiveAuth = draft.auth;
  const checker = useConnectionVerify(props.run, () => props.onConnect(draft));
  function edit<T>(set: (value: T) => void) {
    return (value: T) => {
      checker.reset();
      set(value);
    };
  }

  const connectedOf = (one: ModelProvider) =>
    props.channels.find(
      (channel) =>
        channel.providerId === one.id &&
        (channel.protocol === 'local-client') === (one.local === true),
    );
  const pick = (id: string) => {
    checker.reset();
    setApiKey('');
    setCustomProtocol(undefined);
    if (props.contributed?.some((one) => one.id === id)) {
      props.onContributed?.(id);
      return;
    }
    if (id === CUSTOM_ID) {
      setCustom(true);
      setBaseUrl('');
      setDisplayName('');
      setAuth('bearer');
      setEditingUrl(false);
      return;
    }
    const one = presets.find((candidate) => candidate.id === id)!;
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
  const adopt = (suggestion: Suggestion) => {
    const target = {
      ...verifyTargetOf(draft, provider, custom),
      baseUrl: suggestion.baseUrl,
      protocol: suggestion.protocol,
    };
    setBaseUrl(suggestion.baseUrl);
    setCustomProtocol(
      suggestion.protocol === 'anthropic-messages' ? suggestion.protocol : undefined,
    );
    checker.verify(target);
  };
  const selected = custom || providerId !== undefined;
  const verifying = checker.state.phase === 'verifying' || checker.state.phase === 'passed';
  const ready = selected && derived.complete;
  return (
    <>
      <div className={styles.dialogBody}>
        <div className={styles.stepTools}>
          <Input
            aria-label="搜索提供商"
            data-model-provider-search="true"
            prefix={<MagnifyingGlass size={14} aria-hidden="true" />}
            placeholder="搜索提供商"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {props.onImportLocal === undefined ? null : (
            <Button type="link" data-model-import-local="true" onClick={props.onImportLocal}>
              从本机应用导入
            </Button>
          )}
        </div>
        <ProviderConnectionChoices
          providers={presets}
          extra={props.contributed}
          query={query}
          selectedId={custom ? CUSTOM_ID : providerId}
          connected={(one) => connectedOf(one) !== undefined}
          onSelect={pick}
          onChange={() => {
            checker.reset();
            setProviderId(undefined);
            setCustom(false);
            setApiKey('');
          }}
        />
        {selected && local ? <p className={styles.hint}>{provider.description}</p> : null}
        {selected && !local ? (
          <Form layout="vertical" className={styles.connectForm ?? ''}>
            {custom ? (
              <CustomIdentity
                displayName={displayName}
                duplicate={duplicate}
                auth={auth}
                onDisplayName={edit(setDisplayName)}
                onAuth={edit(setAuth)}
              />
            ) : null}
            {custom || editingUrl ? (
              <Form.Item
                className={styles.connectItem ?? ''}
                label="服务地址"
                required
                {...(effectiveUrl !== '' && problem
                  ? { validateStatus: 'error' as const, help: problem }
                  : {})}
              >
                <Input
                  data-model-channel-base-url="true"
                  value={baseUrl}
                  placeholder="https://127.0.0.1:8080/v1"
                  onChange={(event) => edit(setBaseUrl)(event.target.value)}
                />
              </Form.Item>
            ) : null}
            <ConnectionCredentials
              auth={effectiveAuth}
              apiKey={apiKey}
              keyUrl={custom ? undefined : provider.keyUrl}
              onApiKey={edit(setApiKey)}
              endpoint={custom || editingUrl ? undefined : provider.baseUrl}
              onEdit={() => {
                checker.reset();
                setBaseUrl(provider.baseUrl);
                setEditingUrl(true);
              }}
            />
            <VerifyFeedback state={checker.state} onAdopt={adopt} />
          </Form>
        ) : null}
        {selected && duplicate && !custom ? (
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
          loading={verifying}
          data-model-connect="true"
          onClick={() => {
            if (verifying) {
              return;
            }
            if (local) {
              props.onConnect(draft);
            } else {
              checker.verify(verifyTargetOf(draft, provider, custom));
            }
          }}
        >
          {local ? '连接并读取模型' : '验证并继续'}
        </Button>
      </div>
    </>
  );
}

/** 由表单状态推出这次要连的是什么、能不能提交。纯函数，组件只管渲染。 */
function deriveConnection(input: {
  provider: ModelProvider;
  custom: boolean;
  editingUrl: boolean;
  baseUrl: string;
  displayName: string;
  customProtocol: 'anthropic-messages' | undefined;
  auth: 'bearer' | 'none';
  apiKey: string;
  channels: readonly ListedModelChannel[];
}) {
  const { provider, custom } = input;
  const local = provider.local === true;
  const effectiveUrl = custom || input.editingUrl ? input.baseUrl : provider.baseUrl;
  const effectiveAuth = connectionAuth(custom, input.auth, provider);
  const takenNames = new Set(input.channels.map((channel) => channel.displayName.trim()));
  const baseName = custom ? input.displayName.trim() : providerShortName(provider);
  const name = local ? uniqueAlias(baseName, takenNames) : baseName;
  const duplicate = takenNames.has(name);
  const protocol = custom ? input.customProtocol : provider.protocol;
  const draft: ConnectionDraft = {
    ...(local ? { protocol: 'local-client' as const } : {}),
    ...(!local && protocol !== undefined ? { protocol } : {}),
    ...(!custom && provider.credentialHeader !== undefined
      ? { credentialHeader: provider.credentialHeader }
      : {}),
    displayName: name,
    providerId: provider.id,
    baseUrl: effectiveUrl,
    auth: effectiveAuth,
    apiKey: local ? '' : input.apiKey,
  };
  const problem = baseUrlProblemOf(effectiveUrl);
  const keyMissing = effectiveAuth === 'bearer' && input.apiKey.trim() === '';
  const complete = name !== '' && !duplicate && (local || problem === undefined) && !keyMissing;
  return { local, draft, name, duplicate, problem, complete };
}

function verifyTargetOf(
  draft: ConnectionDraft,
  provider: ModelProvider,
  custom: boolean,
): VerifyTarget {
  return {
    protocol: draft.protocol === 'anthropic-messages' ? draft.protocol : 'openai-compatible',
    baseUrl: draft.baseUrl,
    auth: draft.auth,
    apiKey: draft.apiKey,
    credentialHeader: draft.credentialHeader,
    providerId: draft.providerId,
    sourceName: draft.displayName,
    probeModel: custom ? undefined : provider.models?.[0],
    custom,
  };
}

function CustomIdentity(props: {
  displayName: string;
  duplicate: boolean;
  auth: 'bearer' | 'none';
  onDisplayName: (value: string) => void;
  onAuth: (value: 'bearer' | 'none') => void;
}) {
  return (
    <>
      <Form.Item
        className={styles.connectItem ?? ''}
        label="提供商名称"
        required
        {...(props.duplicate
          ? { validateStatus: 'error' as const, help: '已有同名提供商，请换一个名称。' }
          : {})}
      >
        <Input
          data-model-channel-name="true"
          value={props.displayName}
          onChange={(event) => props.onDisplayName(event.target.value)}
        />
      </Form.Item>
      <Form.Item className={styles.connectItem ?? ''} label="认证方式">
        <Select
          aria-label="认证方式"
          value={props.auth}
          options={[
            { value: 'bearer', label: 'API 密钥' },
            { value: 'none', label: '无需认证' },
          ]}
          onChange={props.onAuth}
        />
      </Form.Item>
    </>
  );
}

function ConnectionCredentials(props: {
  auth: 'bearer' | 'none';
  apiKey: string;
  keyUrl: string | undefined;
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
        {props.auth === 'bearer' && props.keyUrl !== undefined ? (
          <ApiKeyLink url={props.keyUrl} />
        ) : null}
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
