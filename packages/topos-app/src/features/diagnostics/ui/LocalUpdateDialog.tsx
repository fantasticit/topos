import { useState } from 'react';
import { ActionButton, SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { useSystemSettings } from '../application/system-context.js';
import { useSystemResource } from '../application/use-system-resource.js';
import type { UpdatePreparation } from '../model/system-types.js';
import { Notice, ResourceState, SystemDialog } from './SystemPrimitives.js';
import styles from './system-settings.module.css';
export function LocalUpdateDialog({ onClose }: { onClose(): void }) {
  const { port } = useSystemSettings();
  const state = useSystemResource<UpdatePreparation>('update-preparation.read');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const cancel = async () => {
    if (!port || !state.data) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      await port.request('update-preparation.cancel', { revision: state.data.revision });
      await state.reload();
    } catch {
      setError('撤销未完成。请重新读取准备记录后重试。');
    } finally {
      setBusy(false);
    }
  };
  return (
    <SystemDialog title="本地更新准备" onClose={onClose} busy={busy}>
      <ResourceState {...state} retry={() => void state.reload()} />
      {error ? (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      ) : null}
      <Notice>
        在线更新服务未连接。当前没有可用的可信安装器，不会下载、执行安装包或重启应用。
      </Notice>
      <SettingsGroup title="本地安装包">
        <SettingsRow
          title={state.data?.candidate ? '已有准备记录，需重新检查' : '尚未选择安装包'}
          description="原生文件选择授权尚不可用。恢复该能力后才能检查本地安装包。"
        >
          <ActionButton disabled>选择安装包</ActionButton>
        </SettingsRow>
        <SettingsRow
          title="自动安装"
          description="真实性、版本兼容与忙碌检查全部通过后才可交接；当前保持阻断。"
        >
          不可用
        </SettingsRow>
        {state.data?.schedule === 'when-idle' ? (
          <SettingsRow
            title="已保存本机准备意图"
            description="该意图尚未生效，没有安装或重启动作。"
          >
            <ActionButton loading={busy} onClick={() => void cancel()}>
              撤销准备
            </ActionButton>
          </SettingsRow>
        ) : null}
      </SettingsGroup>
    </SystemDialog>
  );
}
