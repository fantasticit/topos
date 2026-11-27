import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionButton,
  EditorDialog,
  TextField,
  TextAreaField,
  SettingsGroup,
  SettingsRow,
} from '@topos/ui/v6.js';
import type {
  PluginInstallPreview,
  PluginManagementBridge,
  PluginPublishDraft,
  PluginSourceDraft,
} from '@/features/capabilities/model/plugin-management.js';
import styles from './plugin-management.module.css';
import { installPreviewOf } from '@/features/capabilities/model/plugin-management.js';
import { useFolderPickerWithError } from '@/shared/ui/FolderPickerProvider.js';

export function PluginSourceDialog(props: {
  readonly bridge: PluginManagementBridge;
  readonly draft: PluginSourceDraft | undefined;
  readonly revision: number;
  readonly onClose: () => void;
  readonly onSaved: () => Promise<void>;
}) {
  const [locator, setLocator] = useState(props.draft?.locator ?? '');
  const [name, setName] = useState(props.draft?.displayName ?? '');
  const [preview, setPreview] = useState<{ locator: string; displayName: string }>();
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState(false);
  const generation = useRef(0);
  const check = async () => {
    if (checking) {
      return;
    }
    const current = ++generation.current;
    setChecking(true);
    setFailed(false);
    try {
      const value = (await props.bridge.call('plugin.sources.preview', { locator })) as {
        locator: string;
        displayName: string;
      };
      if (current !== generation.current) {
        return;
      }
      setPreview(value);
      if (name === '') {
        setName(value.displayName);
      }
    } catch {
      setFailed(true);
    } finally {
      setChecking(false);
    }
  };
  return (
    <EditorDialog
      open
      title={preview === undefined ? '添加插件来源' : '来源预览'}
      onClose={props.onClose}
      submitLabel="保存来源草稿"
      disabled={preview === undefined || checking}
      onSubmit={async () => {
        try {
          await props.bridge.call('plugin.sources.save', {
            locator: preview!.locator,
            displayName: name,
            expectedRevision: props.revision,
            ...(props.draft === undefined ? {} : { id: props.draft.id }),
          });
        } catch (error) {
          await props.onSaved();
          throw error;
        }
        await props.onSaved();
      }}
    >
      <div className={styles.form}>
        <p>仅在本机解析 HTTPS 地址，不访问来源、不发送认证信息。</p>
        <TextField
          label="来源链接"
          value={locator}
          maxLength={2048}
          onChange={(event) => {
            ++generation.current;
            setLocator(event.target.value);
            setPreview(undefined);
          }}
        />
        <ActionButton
          disabled={locator.trim() === '' || checking}
          loading={checking}
          onClick={() => void check()}
        >
          预览来源
        </ActionButton>
        {failed ? (
          <p role="alert">地址无法解析。请使用不含凭据、查询参数或片段的完整 HTTPS 地址。</p>
        ) : null}
        {preview === undefined ? null : (
          <>
            <TextField
              label="来源名称"
              value={name}
              maxLength={200}
              onChange={(event) => setName(event.target.value)}
            />
            <SettingsGroup title="来源信息">
              <SettingsRow title={preview.displayName} description={preview.locator}>
                {null}
              </SettingsRow>
              <SettingsRow
                title="尚未连接来源服务"
                description="只保存当前用户的本机草稿，不导入插件，也不验证来源身份。"
              >
                {null}
              </SettingsRow>
            </SettingsGroup>
          </>
        )}
      </div>
    </EditorDialog>
  );
}
export function PluginPublishDraftDialog(props: {
  readonly bridge: PluginManagementBridge;
  readonly draft: PluginPublishDraft | undefined;
  readonly candidate: PluginInstallPreview | undefined;
  readonly revision: number;
  readonly onClose: () => void;
  readonly onSaved: () => Promise<void>;
  readonly onCandidate: (candidate: PluginInstallPreview) => void;
}) {
  const [name, setName] = useState(props.draft?.name ?? '');
  const [version, setVersion] = useState(props.draft?.version ?? '');
  const [summary, setSummary] = useState(props.draft?.summary ?? '');
  const candidate = props.candidate;
  const pick = useFolderPickerWithError();
  const [checking, setChecking] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false);
  const lifecycle = useMemo(() => ({ active: true, owner: props.bridge }), [props.bridge]);
  useEffect(() => {
    lifecycle.active = true;
    return () => {
      lifecycle.active = false;
    };
  }, [lifecycle]);
  const inspect = async () => {
    if (pick === undefined || checking) {
      return;
    }
    setChecking(true);
    setCheckFailed(false);
    try {
      const source = await pick();
      if (source !== undefined) {
        props.onCandidate(
          installPreviewOf(await props.bridge.call('plugin.install.inspect', { source })),
        );
      }
    } catch {
      setCheckFailed(true);
    } finally {
      setChecking(false);
    }
  };
  const matches =
    candidate?.canInstall === true && name === candidate.title && version === candidate.version;
  return (
    <EditorDialog
      open
      title="准备发布插件"
      onClose={props.onClose}
      submitLabel="保存发布草稿"
      disabled={name.trim() === '' || version.trim() === '' || checking}
      onSubmit={async () => {
        try {
          await props.bridge.call('plugin.publish-drafts.save', {
            name,
            version,
            summary,
            expectedRevision: props.revision,
            ...(props.draft === undefined ? {} : { id: props.draft.id }),
            ...(matches ? { candidateId: candidate.candidateId } : {}),
          });
        } catch (error) {
          await props.onSaved();
          throw error;
        }
        await props.onSaved();
      }}
    >
      <div className={styles.form}>
        <p>发布服务尚未连接。可先保存本机草稿，当前操作不会发布或上传内容。</p>
        <TextField
          label="插件名称"
          value={name}
          maxLength={200}
          onChange={(event) => setName(event.target.value)}
        />
        <TextField
          label="版本"
          value={version}
          maxLength={100}
          onChange={(event) => setVersion(event.target.value)}
        />
        <TextAreaField
          label="说明"
          value={summary}
          maxLength={4000}
          rows={5}
          onChange={(event) => setSummary(event.target.value)}
        />
        <SettingsGroup title="本地检查">
          <SettingsRow
            title={matches ? '已关联本次检查' : '尚未关联有效检查'}
            description={
              matches
                ? `${candidate.title} · ${candidate.version}`
                : '未关联检查也可以保存草稿；名称和版本须与检查的内容一致。'
            }
          >
            {null}
          </SettingsRow>
        </SettingsGroup>
        <ActionButton
          disabled={pick === undefined || checking}
          loading={checking}
          onClick={() => void inspect()}
        >
          检查本地内容
        </ActionButton>
        {checkFailed ? (
          <p role="alert">本地检查未完成，可重新选择目录或保存未检查的草稿。</p>
        ) : null}
        {candidate === undefined ? null : (
          <ActionButton
            onClick={() => {
              setName(candidate.title);
              setVersion(candidate.version);
            }}
          >
            使用已检查的名称与版本
          </ActionButton>
        )}
      </div>
    </EditorDialog>
  );
}
