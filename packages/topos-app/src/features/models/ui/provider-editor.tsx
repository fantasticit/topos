import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { normalizedBaseUrl } from '@/features/models/model/model-channel-url.js';
import { Alert, Form, Select } from 'antd';
import { Button, Input } from '@topos/ui/controls.js';
import { useState } from 'react';
import { AppModal } from '../../../shared/ui/AppOverlay.js';

import { type ListedModelChannel } from '@/platform/host/contracts/model-listings.js';
import { baseUrlProblemOf, providerGroups } from '../model/model-providers.js';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function ProviderEditor(props: {
  channels: readonly ListedModelChannel[];
  editing: ListedModelChannel;
  onClose: () => void;
  onSaved: (channelId: string) => void;
  onSave: (draft: Record<string, unknown>) => Promise<unknown>;
}) {
  const [providerId, setProviderId] = useState(providerIdFor(props.editing));
  const [displayName, setDisplayName] = useState(props.editing.displayName);
  const [baseUrl, setBaseUrl] = useState(props.editing.baseUrl);
  const [auth, setAuth] = useState<'bearer' | 'none'>(props.editing.auth);
  const [apiKey, setApiKey] = useState('');
  const [clearApiKey, setClearApiKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const duplicate = props.channels.some(
    (channel) =>
      channel.id !== props.editing.id && channel.displayName.trim() === displayName.trim(),
  );
  const problem = baseUrlProblemOf(baseUrl);
  const credentialBoundaryChanged =
    providerIdFor(props.editing) !== providerId ||
    normalizedBaseUrl(props.editing.baseUrl) !== normalizedBaseUrl(baseUrl) ||
    props.editing.auth !== auth;
  const credentialConfirmationRequired =
    props.editing.apiKeySet && credentialBoundaryChanged && apiKey.trim() === '' && !clearApiKey;
  const ready =
    displayName.trim() !== '' &&
    problem === undefined &&
    !duplicate &&
    !credentialConfirmationRequired;
  return (
    <AppModal
      open
      title="修改提供商连接"
      onCancel={props.onClose}
      footer={[
        <Button key="cancel" onClick={props.onClose}>
          取消
        </Button>,
        <WaitButton
          key="save"
          type="primary"
          data-model-channel-save="true"
          waiting={busy}
          disabled={busy || !ready}
          onClick={() => {
            setBusy(true);
            setSaveError('');
            void props
              .onSave({
                id: props.editing.id,
                displayName: displayName.trim(),
                providerId,
                protocol: 'openai-compatible',
                baseUrl: baseUrl.trim(),
                auth,
                ...(apiKey.trim() === '' ? {} : { apiKey: apiKey.trim() }),
                ...(clearApiKey ? { clearApiKey: true } : {}),
              })

              .then(() => props.onSaved(props.editing.id))
              .catch((error: unknown) => setSaveError(messageOf(error)))
              .finally(() => setBusy(false));
          }}
        >
          保存并读取模型
        </WaitButton>,
      ]}
    >
      {saveError === '' ? null : (
        <Alert
          type="error"
          showIcon
          title="无法保存提供商连接"
          description={`${saveError} 请检查后重试。`}
          data-model-channel-save-error="true"
        />
      )}
      <Form layout="vertical">
        <Form.Item label="提供商">
          <Select value={providerId} options={[...providerGroups()]} onChange={setProviderId} />
        </Form.Item>
        <Form.Item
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
        <Form.Item
          label="服务地址"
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
              { value: 'bearer', label: 'API 密钥' },
              { value: 'none', label: '无需认证' },
            ]}
            onChange={setAuth}
          />
        </Form.Item>
        {auth === 'bearer' || props.editing.apiKeySet ? (
          <Form.Item
            label={auth === 'bearer' ? 'API 密钥' : '已保存的 API 密钥'}
            {...(credentialConfirmationRequired
              ? {
                  validateStatus: 'error' as const,
                  help:
                    auth === 'bearer'
                      ? '连接信息已变更，请重新填写 API 密钥，或明确清除已保存的密钥。'
                      : '认证方式已变更，请明确清除已保存的密钥。',
                }
              : {
                  extra: '留空会保留已保存的密钥。',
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
              disabled={!props.editing.apiKeySet}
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

function providerIdFor(channel: ListedModelChannel): string {
  return channel.providerId ?? 'custom';
}
