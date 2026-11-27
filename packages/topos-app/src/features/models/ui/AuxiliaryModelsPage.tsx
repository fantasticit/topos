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
      <AuxiliaryRouteSettings visible={props.visible} />
      {error === '' ? null : (
        <div role="alert" className={styles.error}>
          {error}
          <ActionButton onClick={() => setRevision((one) => one + 1)}>重试</ActionButton>
        </div>
      )}
      {additional?.length === 0 ? null : (
        <SettingsGroup
          title="后台辅助"
          description="用途由真实功能提供；独立绑定模型，不支持时不会自动切换来源。设置不会触发请求或改变主任务模型。"
        >
          {purposes === undefined ? (
            <SettingsRow title="正在加载辅助用途">{null}</SettingsRow>
          ) : (
            additional?.map((purpose) => (
              <SettingsRow
                key={purpose.key}
                title={purpose.title}
                description={
                  purpose.canConfigure ? undefined : '当前版本尚未提供此用途，保留现有任务内容。'
                }
              >
                <SelectField
                  label={`${purpose.title}模型`}
                  disabled={busy || !purpose.canConfigure || port.run === undefined}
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
            ))
          )}
        </SettingsGroup>
      )}
    </div>
  );
}
