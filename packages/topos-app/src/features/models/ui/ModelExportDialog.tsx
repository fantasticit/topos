import { useState } from 'react';
import { Checkbox, EditorDialog, SettingsRow } from '@topos/ui/v6.js';
import type { ListedModelChannel, ListedModel } from '@/platform/host/contracts/model-listings.js';
import { objectOf, errorMessage, type ModelAction } from '../model/model-management.js';
import styles from './model-management.module.css';

/** 文件下载和剪贴板各等待其真实客户端动作，不将配置生成等同于文件已写成。 */
export function ModelExportDialog(props: {
  channels: readonly ListedModelChannel[];
  models: readonly ListedModel[];
  run: ModelAction;
  link: boolean;
  onClose(): void;
}) {
  const available = props.channels.filter((one) => one.protocol !== 'local-client');
  const [selected, setSelected] = useState(available.map((one) => one.id));
  const [profiles, setProfiles] = useState(true);
  const [parameters, setParameters] = useState(true);
  const [selectedModels, setSelectedModels] = useState(props.models.map((one) => one.id));
  const [error, setError] = useState('');
  return (
    <EditorDialog
      open
      title={props.link ? '分享模型配置' : '导出模型配置'}
      submitLabel={props.link ? '复制无密钥链接' : '下载配置文件'}
      onClose={props.onClose}
      disabled={selected.length === 0}
      onSubmit={async () => {
        setError('');
        try {
          const value = objectOf(
            await props.run('model.exchange.export', {
              kind: props.link ? 'link' : 'file',
              channelIds: selected,
              profileIds: selectedModels,
              includeProfiles: profiles,
              includeParameters: parameters,
            }),
          );
          if (props.link) {
            if (typeof value.link !== 'string' || navigator.clipboard === undefined) {
              throw new Error('剪贴板不可用，请改用文件导出。');
            }
            try {
              await navigator.clipboard.writeText(value.link);
            } catch {
              throw new Error('无法复制配置链接，请允许剪贴板访问，或改用文件导出。');
            }
          } else {
            if (typeof value.content !== 'string') {
              throw new Error('导出配置无法读取，请重试。');
            }
            const url = URL.createObjectURL(
              new Blob([value.content], { type: 'application/json' }),
            );
            const anchor = document.createElement('a');
            anchor.href = url;
            anchor.download = 'topos-models.json';
            document.body.append(anchor);
            anchor.click();
            anchor.remove();
            URL.revokeObjectURL(url);
          }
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
        {available.length === 0 ? (
          <p>暂无可导出的 API 来源。本机客户端配置不参与配置交换。</p>
        ) : null}
        <p className={styles.muted}>
          不包含密钥、任务内容、用途绑定或全局默认。下载由系统下载列表管理，请在下载列表中确认文件结果。
        </p>
        {available.map((one) => (
          <SettingsRow key={one.id} title={one.displayName}>
            <Checkbox
              checked={selected.includes(one.id)}
              onChange={(event) =>
                setSelected(
                  event.target.checked
                    ? [...selected, one.id]
                    : selected.filter((id) => id !== one.id),
                )
              }
            />
          </SettingsRow>
        ))}
        <label>
          <Checkbox checked={profiles} onChange={(event) => setProfiles(event.target.checked)} />{' '}
          包含模型清单
        </label>
        <label>
          <Checkbox
            checked={parameters}
            disabled={!profiles}
            onChange={(event) => setParameters(event.target.checked)}
          />{' '}
          包含模型参数
        </label>
        {profiles
          ? props.models
              .filter((model) => selected.includes(model.channelId))
              .map((model) => (
                <SettingsRow
                  key={model.id}
                  title={model.displayName}
                  description={model.channelDisplayName}
                >
                  <Checkbox
                    aria-label={`导出${model.displayName}`}
                    checked={selectedModels.includes(model.id)}
                    onChange={(event) =>
                      setSelectedModels(
                        event.target.checked
                          ? [...selectedModels, model.id]
                          : selectedModels.filter((id) => id !== model.id),
                      )
                    }
                  />
                </SettingsRow>
              ))
          : null}
      </div>
    </EditorDialog>
  );
}
