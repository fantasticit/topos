import { useEffect, useState } from 'react';
import { ActionButton, SelectField, SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { useModelSettingsPort } from '../application/model-settings-context.js';
import { errorMessage, type AuxiliaryPurpose } from '../model/model-management.js';
import { isListedModelCompatible } from '../model/model-compatibility.js';

/** 按公开用途目录的归属投影模型槽；不要求用户转到另一处设置。 */
export function PluginPurposeSettings(props: {
  pluginId: string;
  visible: boolean;
  onSaved: () => void;
}) {
  const { run, models } = useModelSettingsPort();
  const [purposes, setPurposes] = useState<AuxiliaryPurpose[]>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!props.visible || !run) {
      return;
    }
    let current = true;
    setError('');
    void run('model.auxiliary.list', {}).then(
      (raw) => {
        if (current) {
          setPurposes(
            (raw as { purposes: AuxiliaryPurpose[] }).purposes.filter(
              (one) => one.ownerId === props.pluginId,
            ),
          );
        }
      },
      (cause) => {
        if (current) {
          setError(errorMessage(cause));
        }
      },
    );
    return () => {
      current = false;
    };
  }, [run, props.pluginId, props.visible, revision]);
  const save = async (purpose: AuxiliaryPurpose, profileId: string) => {
    if (!run) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      await run('model.auxiliary.set', {
        pluginId: props.pluginId,
        key: purpose.key,
        ...(profileId ? { profileId } : {}),
      });
      setRevision((value) => value + 1);
      props.onSaved();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  if (!error && !purposes?.length) {
    return null;
  }
  return (
    <SettingsGroup title="模型配置" description="选择后自动保存，下次使用时生效。">
      {error ? (
        <div role="alert">
          {error}
          <ActionButton onClick={() => setRevision((value) => value + 1)}>重试</ActionButton>
        </div>
      ) : null}
      {purposes?.map((purpose) => {
        const compatible = models.filter(
          (model) => !model.interactiveOnly && isListedModelCompatible(model, purpose.requirements),
        );
        return (
          <SettingsRow
            key={purpose.key}
            title={purpose.title}
            description={
              compatible.length === 0
                ? '请先在「设置 → 模型」中添加兼容模型。'
                : '选择用于此功能的模型；输入内容将发送到该模型配置的服务。'
            }
          >
            <SelectField
              label={purpose.title}
              value={purpose.selection?.profileId ?? ''}
              disabled={busy || !run || compatible.length === 0}
              onChange={(event) => void save(purpose, event.target.value)}
            >
              <option value="">未配置</option>
              {compatible.map((model) => (
                <option key={model.id} value={model.id}>
                  {model.displayName} · {model.channelDisplayName}
                </option>
              ))}
            </SelectField>
          </SettingsRow>
        );
      })}
    </SettingsGroup>
  );
}
