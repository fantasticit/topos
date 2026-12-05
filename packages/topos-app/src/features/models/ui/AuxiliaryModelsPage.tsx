import { ModelFavoritesSection } from './ModelFavoritesSection.js';
import { AuxiliaryRouteSettings } from './AuxiliaryRouteSettings.js';
import { useEffect, useState } from 'react';
import { ActionButton } from '@topos/ui/v6.js';
import type { SettingsPageContext } from '@/shared/lib/settings-page.js';
import { useModelSettingsPort } from '../application/model-settings-context.js';
import { errorMessage, objectOf, type AuxiliaryPurpose } from '../model/model-management.js';
import { capabilityRowsOf } from '@/features/capabilities/data/index.js';
import type { CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import { AuxiliaryPurposeCard } from './AuxiliaryPurposeCard.js';
import styles from './model-management.module.css';

export function AuxiliaryModelsPage(props: SettingsPageContext) {
  const port = useModelSettingsPort();
  const { run } = port;
  const [purposes, setPurposes] = useState<readonly AuxiliaryPurpose[]>();
  const [error, setError] = useState('');
  const [owners, setOwners] = useState<readonly CapabilityRow[]>([]);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let live = true;
    if (props.visible) {
      setError('');
      setPurposes(undefined);
      setOwners([]);
      void Promise.all([
        run?.('model.auxiliary.list', {}) ?? Promise.reject(new Error('后台服务未连接。')),
        run?.('plugin.list', {}),
      ])
        .then(([raw, plugins]) => {
          const value = objectOf(raw);
          if (!Array.isArray(value.purposes)) {
            throw new Error('辅助用途响应不完整。');
          }
          if (live) {
            setPurposes(value.purposes as AuxiliaryPurpose[]);
            setOwners(capabilityRowsOf(plugins));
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
        <AuxiliaryPurposeCard
          key={purpose.key}
          purpose={purpose}
          owner={owners.find((one) => one.packageName === purpose.ownerId)}
          visible={props.visible}
          onSaved={() => setRevision((one) => one + 1)}
          onConfigure={() => props.navigate('model')}
        />
      ))}
      {port.models.length > 0 || props.section === 'favorites' ? (
        <ModelFavoritesSection readOnly={port.models.length === 0} />
      ) : null}
    </div>
  );
}
