import { ModelFavoritesSection } from './ModelFavoritesSection.js';
import { AuxiliaryRouteSettings } from './AuxiliaryRouteSettings.js';
import { useEffect, useState } from 'react';
import { ActionButton, SelectField, SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import type { SettingsPageContext } from '@/shared/lib/settings-page.js';
import { useModelSettingsPort } from '../application/model-settings-context.js';
import { errorMessage, objectOf, type AuxiliaryPurpose } from '../model/model-management.js';
import { isListedModelCompatible } from '../model/model-compatibility.js';
import styles from './model-management.module.css';

export function AuxiliaryModelsPage(props: SettingsPageContext) {
  const port = useModelSettingsPort();
  const { run } = port;
  const [purposes, setPurposes] = useState<readonly AuxiliaryPurpose[]>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let live = true;
    if (props.visible) {
      setError('');
      void (run?.('model.auxiliary.list', {}) ?? Promise.reject(new Error('后台服务未连接。')))
        .then((raw) => {
          const value = objectOf(raw);
          if (!Array.isArray(value.purposes)) {
            throw new Error('辅助用途响应不完整。');
          }
          if (live) {
            setPurposes(value.purposes as AuxiliaryPurpose[]);
          }
        })
        .catch((cause) => {
          if (live) {
            setError(errorMessage(cause));
          }
        });
    }
    return () => {
      live = false;
    };
  }, [run, props.visible, revision]);
  const additional = purposes?.filter(
    (purpose) => !['title-generation', 'prompt-recommendation'].includes(purpose.key),
  );
  return (
    <div className={styles.page}>
      {port.models.length === 0 ? (
        <div role="status" className={styles.auxiliaryEmpty}>
          <p>尚未配置模型，请先添加模型供应商。</p>
          <ActionButton onClick={() => props.navigate('model')}>添加模型供应商</ActionButton>
        </div>
      ) : null}
      <AuxiliaryRouteSettings visible={props.visible} />
      {error === '' ? null : (
        <div role="alert" className={styles.error}>
          {error}
          <ActionButton onClick={() => setRevision((one) => one + 1)}>重试</ActionButton>
        </div>
      )}
      {purposes === undefined && !error ? <p role="status">正在加载辅助用途…</p> : null}
      {additional?.map((purpose) => (
        <SettingsGroup
          key={purpose.key}
          id={purpose.key}
          title={purpose.title}
          description={purpose.canConfigure ? '为此用途独立绑定兼容模型。' : '当前用途暂不可配置。'}
        >
          <SettingsRow title="启用" description="此用途由所属功能控制启用，此处仅管理模型绑定。">
            <span>未提供独立开关</span>
          </SettingsRow>
          <SettingsRow title="用途模型">
            <SelectField
              label={`${purpose.title}模型`}
              disabled={
                busy || !purpose.canConfigure || port.run === undefined || port.models.length === 0
              }
              value={purpose.selection?.profileId ?? ''}
              onChange={(event) => {
                const profileId = event.target.value;
                setBusy(true);
                void port
                  .run?.('model.auxiliary.set', {
                    pluginId: purpose.ownerId,
                    key: purpose.key,
                    ...(profileId === '' ? {} : { profileId }),
                  })
                  .then(
                    () => setRevision((one) => one + 1),
                    (cause) => setError(errorMessage(cause)),
                  )
                  .finally(() => setBusy(false));
              }}
            >
              <option value="">{purpose.canConfigure ? '未单独绑定' : '尚未提供'}</option>
              {port.models
                .filter(
                  (model) =>
                    !port.channels.some(
                      (channel) =>
                        channel.id === model.channelId && channel.protocol === 'local-client',
                    ) && isListedModelCompatible(model, purpose.requirements),
                )
                .map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.displayName} · {model.channelDisplayName}
                  </option>
                ))}
            </SelectField>
          </SettingsRow>
          <SettingsRow
            title="连接状态"
            description="此用途尚未提供独立连接检查，请在所属功能中验证。"
          >
            <span>未检查</span>
            <ActionButton disabled>检查连接</ActionButton>
          </SettingsRow>
        </SettingsGroup>
      ))}
      {port.models.length > 0 || props.section === 'favorites' ? (
        <ModelFavoritesSection readOnly={port.models.length === 0} />
      ) : null}
    </div>
  );
}
