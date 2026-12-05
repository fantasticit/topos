import { useEffect, useRef, useState } from 'react';
import { ActionButton, SelectField, SettingsGroup, SettingsRow, Switch } from '@topos/ui/v6.js';
import type { CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import { useModelSettingsPort } from '../application/model-settings-context.js';
import { catalogListingOf } from '../model/model-catalog.js';
import { errorMessage, type AuxiliaryPurpose } from '../model/model-management.js';
import { isListedModelCompatible } from '../model/model-compatibility.js';

/** 绑定属于用途，启停属于声明该用途的功能，沿用宿主依赖与锁定判据。 */
export function AuxiliaryPurposeCard(props: {
  purpose: AuxiliaryPurpose;
  owner: CapabilityRow | undefined;
  visible: boolean;
  onSaved(): void;
  onConfigure(): void;
}) {
  const port = useModelSettingsPort();
  const { purpose, owner } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const generation = useRef(0);
  useEffect(() => {
    generation.current += 1;
    setStatus('');
    setError('');
    setBusy(false);
    return () => {
      generation.current += 1;
    };
  }, [port.run, props.visible, purpose.selection?.profileId, owner?.enabled]);
  const options = port.models.filter(
    (model) =>
      !model.interactiveOnly &&
      !port.channels.some(
        (channel) => channel.id === model.channelId && channel.protocol === 'local-client',
      ) &&
      isListedModelCompatible(model, purpose.requirements),
  );
  const selected = options.find((model) => model.id === purpose.selection?.profileId);
  const locked = Boolean(owner?.pinned || owner?.lockedBy || owner?.requiredBy?.length);
  const perform = async (action: () => Promise<void>) => {
    const ticket = ++generation.current;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await action();
    } catch (cause) {
      if (ticket === generation.current) {
        setError(errorMessage(cause));
      }
    } finally {
      if (ticket === generation.current) {
        setBusy(false);
      }
    }
  };
  const save = (method: string, params: Record<string, unknown>) =>
    perform(async () => {
      const ticket = generation.current;
      await port.run!(method, params);
      if (ticket === generation.current) {
        props.onSaved();
      }
    });
  const check = () =>
    perform(async () => {
      const ticket = generation.current;
      const channel = port.channels.find((one) => one.id === selected?.channelId);
      if (!channel || !selected) {
        throw new Error('模型来源不可用，请重新选择兼容模型。');
      }
      let message = '服务连接已验证；实际调用请在对应功能中验证。';
      if (channel.provider) {
        await port.run!('model.provider.refresh', { channelId: channel.id });
      } else {
        const listing = catalogListingOf(
          await port.run!('model.catalog.list', { channelId: channel.id }),
        );
        if (listing.degraded) {
          throw new Error(`${listing.degraded}，未能验证连接。请检查供应商配置。`);
        }
        message = listing.entries.some((one) => one.id === selected.remoteModelId)
          ? '服务已连接，目录包含所选模型；实际调用请在对应功能中验证。'
          : '服务已连接，但目录未列出所选模型；请核对模型名称或在对应功能中验证。';
      }
      if (ticket === generation.current) {
        setStatus(message);
      }
    });
  let enableDescription = '与插件设置共用开关；同一功能的其他用途也会同步启停。';
  if (owner?.blockedBy) {
    enableDescription = '所需功能尚未启用，请先在插件设置中启用依赖。';
  } else if (locked) {
    enableDescription = owner?.pinned || '此功能由部署配置或必备依赖固定启用。';
  } else if (owner?.activation === 'next-run') {
    enableDescription += '下次运行时生效。';
  }
  return (
    <SettingsGroup
      id={purpose.key}
      title={purpose.title}
      description="为此用途选择模型，选择后自动保存。"
    >
      <SettingsRow title="所属功能启用" description={enableDescription}>
        <Switch
          aria-label={`启用${purpose.title}所属功能`}
          checked={owner?.selfEnabled ?? false}
          disabled={busy || !port.run || !owner || locked}
          onChange={(enabled) =>
            void save('plugin.set-enabled', { pluginId: purpose.ownerId, enabled })
          }
        />
      </SettingsRow>
      <SettingsRow
        title="用途模型"
        description={
          options.length === 0
            ? '尚无兼容模型，请先添加支持此用途的模型。'
            : '仅显示兼容模型；不改变对话模型。'
        }
      >
        <SelectField
          label={`${purpose.title}模型`}
          value={purpose.selection?.profileId ?? ''}
          disabled={busy || !purpose.canConfigure || !port.run}
          onChange={(event) =>
            void save('model.auxiliary.set', {
              pluginId: purpose.ownerId,
              key: purpose.key,
              ...(event.target.value === '' ? {} : { profileId: event.target.value }),
            })
          }
        >
          <option value="">请选择模型</option>
          {purpose.selection && !selected ? (
            <option value={purpose.selection.profileId}>已绑定模型不可用，请重新选择</option>
          ) : null}
          {options.map((model) => (
            <option key={model.id} value={model.id}>
              {model.displayName} · {model.channelDisplayName}
            </option>
          ))}
        </SelectField>
        {options.length === 0 ? (
          <ActionButton onClick={props.onConfigure}>配置模型供应商</ActionButton>
        ) : null}
      </SettingsRow>
      <SettingsRow title="连接状态" description="检查模型配置与服务连接，不执行生成或转写。">
        <ActionButton
          disabled={
            busy || !port.run || !selected || !owner?.enabled || purpose.availability !== 'bound'
          }
          onClick={() => void check()}
        >
          {busy ? '正在处理…' : '检查连接'}
        </ActionButton>
        <span role="status">{status || (owner?.enabled ? '未检查' : '所属功能未启用')}</span>
      </SettingsRow>
      {error ? <p role="alert">{error}</p> : null}
    </SettingsGroup>
  );
}
