import { useState } from 'react';
import { ActionButton, EditorDialog, SelectField, TextField } from '@topos/ui/v6.js';
import type { ListedModelChannel } from '@/platform/host/contracts/model-listings.js';
import { normalizedBaseUrl } from '../model/model-channel-url.js';
import {
  baseUrlProblemOf,
  providerGroups,
  providerOf,
  providerShortName,
  authOfProvider,
} from '../model/model-providers.js';
import { errorMessage, objectOf } from '../model/model-management.js';
import styles from './model-management.module.css';

export function ProviderEditor(props: {
  channels: readonly ListedModelChannel[];
  excludedProviderIds?: readonly string[];
  editing?: ListedModelChannel | undefined;
  initialProviderId?: string | undefined;
  onBack?: (() => void) | undefined;
  onClose(): void;
  onSaved(channelId: string): void;
  onSave(draft: Record<string, unknown>): Promise<unknown>;
}) {
  const initial = props.editing;
  const preset = providerOf(props.initialProviderId ?? 'custom');
  const [providerId, setProviderId] = useState(initial?.providerId ?? preset.id);
  const [displayName, setDisplayName] = useState(
    initial?.displayName ?? (preset.id === 'custom' ? '' : providerShortName(preset)),
  );
  const [baseUrl, setBaseUrl] = useState(initial?.baseUrl ?? preset.baseUrl);
  const [auth, setAuth] = useState<'bearer' | 'none'>(initial?.auth ?? authOfProvider(preset.id));
  const [apiKey, setApiKey] = useState('');
  const [clearApiKey, setClearApiKey] = useState(false);
  const [error, setError] = useState('');
  const duplicate = props.channels.some(
    (one) => one.id !== initial?.id && one.displayName.trim() === displayName.trim(),
  );
  const problem = baseUrlProblemOf(baseUrl);
  const boundaryChanged =
    initial !== undefined &&
    ((initial.providerId ?? 'custom') !== providerId ||
      normalizedBaseUrl(initial.baseUrl) !== normalizedBaseUrl(baseUrl) ||
      initial.auth !== auth);
  const needsCredentialConfirmation =
    initial?.apiKeySet === true && boundaryChanged && apiKey.trim() === '' && !clearApiKey;
  return (
    <EditorDialog
      open
      title={initial === undefined ? '添加模型来源' : '编辑模型来源'}
      onClose={props.onClose}
      submitLabel="保存来源"
      disabled={
        displayName.trim() === '' ||
        problem !== undefined ||
        duplicate ||
        needsCredentialConfirmation
      }
      onSubmit={async () => {
        setError('');
        try {
          const result = objectOf(
            await props.onSave({
              ...(initial === undefined ? {} : { id: initial.id }),
              displayName: displayName.trim(),
              providerId,
              protocol: 'openai-compatible',
              baseUrl: baseUrl.trim(),
              auth,
              ...(apiKey.trim() === '' ? {} : { apiKey: apiKey.trim() }),
              ...(clearApiKey ? { clearApiKey: true } : {}),
            }),
          );
          if (typeof result.id !== 'string') {
            throw new Error('来源保存响应无法读取，请刷新后检查。');
          }
          props.onSaved(result.id);
        } catch (cause) {
          setError(errorMessage(cause));
          throw cause;
        }
      }}
    >
      <div className={styles.form}>
        {error === '' ? null : (
          <div role="alert" className={styles.error}>
            {error}
          </div>
        )}
        {props.onBack ? (
          <ActionButton emphasis="tool" onClick={props.onBack}>
            重新选择供应商
          </ActionButton>
        ) : null}
        {props.onBack ? (
          <p>{providerShortName(providerOf(providerId))}</p>
        ) : (
          <SelectField
            label="提供商"
            value={providerId}
            onChange={(event) => setProviderId(event.target.value)}
          >
            {providerGroups().map((group) => (
              <optgroup key={group.label} label={group.label}>
                {group.options
                  .filter((one) => !props.excludedProviderIds?.includes(one.value))
                  .map((one) => (
                    <option key={one.value} value={one.value}>
                      {one.label}
                    </option>
                  ))}
              </optgroup>
            ))}
          </SelectField>
        )}
        <TextField
          label="来源名称"
          value={displayName}
          onChange={(event) => setDisplayName(event.target.value)}
          {...(duplicate ? { error: '名称已存在，请设置独立名称。' } : {})}
        />
        <TextField
          label="服务地址"
          value={baseUrl}
          onChange={(event) => setBaseUrl(event.target.value)}
          {...(baseUrl !== '' && problem !== undefined ? { error: problem } : {})}
        />
        <SelectField
          label="认证方式"
          value={auth}
          onChange={(event) => setAuth(event.target.value as 'bearer' | 'none')}
        >
          <option value="bearer">API 密钥</option>
          <option value="none">无需认证</option>
        </SelectField>
        {auth !== 'bearer' ? null : (
          <TextField
            label="API 密钥"
            type="password"
            autoComplete="new-password"
            value={apiKey}
            disabled={clearApiKey}
            onChange={(event) => setApiKey(event.target.value)}
          />
        )}
        {initial?.apiKeySet ? (
          <ActionButton
            emphasis="tool"
            danger
            onClick={() => {
              setClearApiKey(!clearApiKey);
              setApiKey('');
            }}
          >
            {clearApiKey ? '取消清除密钥' : '清除已保存密钥'}
          </ActionButton>
        ) : null}
        {needsCredentialConfirmation ? (
          <p role="alert" className={styles.error}>
            认证目的地已变化，请重新填写密钥，或明确清除已保存凭据后再保存。
          </p>
        ) : (
          <p className={styles.muted}>
            密钥只保存到本机。保存来源不会读取目录或测试连接，您可保存后单独读取模型。
          </p>
        )}
      </div>
    </EditorDialog>
  );
}
