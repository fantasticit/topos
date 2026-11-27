import { JsonFileInput } from '@/platform/desktop/JsonFileInput.js';
import { useEffect, useRef, useState } from 'react';
import {
  ActionButton,
  Checkbox,
  EditorDialog,
  SelectField,
  SettingsGroup,
  SettingsRow,
  TextField,
} from '@topos/ui/v6.js';
import { errorMessage, objectOf, type ModelAction } from '../model/model-management.js';
import styles from './model-management.module.css';

interface PreviewItem {
  itemId: string;
  sourceLabel: string;
  safeEndpoint: string;
  hasCredential: boolean;
  action: string;
  issues: string[];
  profiles: { itemId: string; label: string; purpose: string; canBeDefault?: boolean }[];
}
interface Preview {
  draftId: string;
  expiresAt: number;
  defaultRequired: boolean;
  items: PreviewItem[];
}
type Kind = 'file' | 'link' | 'local';
function previewOf(raw: unknown): Preview {
  const value = objectOf(raw);
  if (
    typeof value.draftId !== 'string' ||
    !Array.isArray(value.items) ||
    typeof value.expiresAt !== 'number'
  ) {
    throw new Error('配置预览不完整，请重新读取。');
  }
  return value as unknown as Preview;
}
const sourceNames: Record<string, string> = {
  'claude-code': 'Claude Code',
  opencode: 'OpenCode',
  codex: 'Codex',
};
const sourceStates: Record<string, string> = {
  missing: '未发现配置',
  'needs-input': '需要补充静态认证或模型',
  'unsupported-protocol': '当前模型协议暂不支持',
  'unsupported-format': '配置格式暂不支持',
  'read-error': '无法读取，请检查文件权限',
  invalid: '配置无法解析',
  ready: '发现可导入配置',
};

export function ModelExchangeDialog(props: {
  kind: Kind;
  run: ModelAction;
  onClose(): void;
  onImported(): void;
}) {
  const [source, setSource] = useState('');
  const file = useRef<File | undefined>(undefined);
  const [preview, setPreview] = useState<Preview>();
  const [scanned, setScanned] = useState<readonly Record<string, unknown>[]>([]);
  const [candidates, setCandidates] = useState<readonly Preview[]>([]);
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [channels, setChannels] = useState<readonly string[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [defaultRef, setDefaultRef] = useState('');
  const [credentials, setCredentials] = useState(false);
  const [busy, setBusy] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [scanRevision, setScanRevision] = useState(0);
  const [error, setError] = useState('');
  const drafts = useRef(new Set<string>());
  const alive = useRef(true);
  const { run } = props;
  const adopt = (next: Preview) => {
    drafts.current.add(next.draftId);
    setPreview(next);
    setChannels(next.items.map((one) => one.itemId));
    setSelected(next.items.flatMap((one) => one.profiles.map((model) => model.itemId)));
    setCredentials(false);
    setDefaultRef('');
    setNames({});
  };
  useEffect(() => {
    alive.current = true;
    const owned = drafts.current;
    return () => {
      alive.current = false;
      for (const draftId of owned) {
        void run('model.exchange.cancel', { draftId }).catch(() => undefined);
      }
    };
  }, [run]);
  useEffect(() => {
    let live = true;
    if (props.kind === 'local') {
      for (const draftId of drafts.current) {
        void run('model.exchange.cancel', { draftId }).catch(() => undefined);
      }
      drafts.current.clear();
      setPreview(undefined);
      setError('');
      setBusy(true);
      void run('model.local-import.scan', {})
        .then((raw) => {
          if (!Array.isArray(raw)) {
            throw new Error('本机扫描响应不完整。');
          }
          const rows = raw.map(objectOf);
          const found = rows.flatMap((row) =>
            Array.isArray(row.drafts) ? row.drafts.map(previewOf) : [],
          );
          if (!live) {
            for (const item of found) {
              void run('model.exchange.cancel', { draftId: item.draftId }).catch(() => undefined);
            }
            return;
          }
          setScanned(rows);
          setCandidates(found);
          for (const item of found) {
            drafts.current.add(item.draftId);
          }
        })
        .catch((cause) => {
          if (live) {
            setError(errorMessage(cause));
          }
        })
        .finally(() => {
          if (live) {
            setBusy(false);
          }
        });
    }
    return () => {
      live = false;
    };
  }, [props.kind, run, scanRevision]);
  const read = async () => {
    setBusy(true);
    setError('');
    try {
      if (
        props.kind === 'file' &&
        (file.current === undefined || file.current.size > 4 * 1024 * 1024)
      ) {
        throw new Error('请选择不超过 4 MiB 的模型配置文件。');
      }
      const content = props.kind === 'file' ? await file.current!.text() : source;
      if (!alive.current) {
        return;
      }
      const next = previewOf(await run('model.exchange.preview', { kind: props.kind, content }));
      if (!alive.current) {
        await run('model.exchange.cancel', { draftId: next.draftId });
        return;
      }
      adopt(next);
      setSource('');
      file.current = undefined;
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  const hasSecret =
    preview?.items.some((one) => channels.includes(one.itemId) && one.hasCredential) ?? false;
  const defaults =
    preview?.items
      .filter((one) => channels.includes(one.itemId))
      .flatMap((one) =>
        one.profiles.filter(
          (model) =>
            selected.includes(model.itemId) && (model.canBeDefault ?? model.purpose === 'chat'),
        ),
      ) ?? [];
  return (
    <EditorDialog
      open
      title={
        { file: '从文件导入模型配置', link: '输入模型配置链接', local: '从本机应用导入' }[
          props.kind
        ]
      }
      onClose={props.onClose}
      submitLabel="确认导入"
      disabled={
        busy ||
        preview === undefined ||
        channels.length === 0 ||
        (hasSecret && !credentials) ||
        (preview.defaultRequired && defaults.length > 0 && defaultRef === '')
      }
      onSubmit={async () => {
        if (preview === undefined) {
          return;
        }
        setError('');
        setCommitting(true);
        try {
          await run('model.exchange.confirm', {
            draftId: preview.draftId,
            includeCredentials: credentials,
            selectedChannelRefs: channels,
            selectedProfileRefs: selected,
            channelNames: names,
            ...(defaultRef === '' ? {} : { defaultProfileRef: defaultRef }),
          });
          props.onImported();
        } catch (cause) {
          setError(errorMessage(cause));
          throw cause;
        } finally {
          setCommitting(false);
        }
      }}
    >
      <fieldset className={styles.form} aria-label="待导入配置" disabled={committing}>
        <p className={styles.muted}>仅导入明确选择的本机配置；不会测试连接或向远端发送认证信息。</p>
        {error === '' ? null : (
          <div className={styles.error} role="alert">
            {error}
          </div>
        )}
        {props.kind === 'local' ? (
          <>
            <ActionButton
              disabled={busy || committing}
              onClick={() => setScanRevision((one) => one + 1)}
            >
              重新扫描
            </ActionButton>
            {busy ? <p role="status">正在查找本机静态配置</p> : null}
            <div aria-busy={busy}>
              {scanned.map((row, index) => (
                <SettingsRow
                  key={index}
                  title={sourceNames[String(row.source)] ?? '本机应用'}
                  description={sourceStates[String(row.status)] ?? '暂不可用'}
                >
                  {null}
                </SettingsRow>
              ))}
            </div>
            <SelectField
              label="选择本次导入配置"
              value={preview?.draftId ?? ''}
              onChange={(event) => {
                const next = candidates.find((one) => one.draftId === event.target.value);
                if (next !== undefined) {
                  adopt(next);
                }
              }}
            >
              <option value="">请选择</option>
              {candidates.map((item) => (
                <option key={item.draftId} value={item.draftId}>
                  {item.items.map((one) => one.sourceLabel).join('、')}
                </option>
              ))}
            </SelectField>
          </>
        ) : null}
        {props.kind !== 'local' && preview === undefined ? (
          <>
            {props.kind === 'link' ? (
              <TextField
                label="配置链接"
                value={source}
                onChange={(event) => setSource(event.target.value)}
                autoComplete="off"
              />
            ) : (
              <JsonFileInput
                label="选择配置文件"
                disabled={busy}
                onFile={(selectedFile) => {
                  file.current = selectedFile;
                }}
                onError={(cause) => setError(errorMessage(cause))}
              />
            )}
            <ActionButton loading={busy} onClick={() => void read()}>
              读取并预览
            </ActionButton>
          </>
        ) : null}
        {preview === undefined ? null : (
          <>
            <p className={styles.muted}>
              预览有效至 {new Date(preview.expiresAt).toLocaleTimeString()}
              。配置变化后请取消并重新读取。
            </p>
            {preview.items.map((item) => (
              <SettingsGroup
                key={item.itemId}
                title={item.sourceLabel}
                description={item.safeEndpoint}
              >
                <SettingsRow
                  title="导入此来源"
                  description={
                    item.action === 'skip'
                      ? '已存在的连接将复用；仅增加未重复的模型。'
                      : '将创建独立连接，不覆盖已有来源。'
                  }
                >
                  <Checkbox
                    checked={channels.includes(item.itemId)}
                    onChange={(event) =>
                      setChannels(
                        event.target.checked
                          ? [...channels, item.itemId]
                          : channels.filter((id) => id !== item.itemId),
                      )
                    }
                  />
                </SettingsRow>
                {item.issues.includes('name-conflict') ? (
                  <TextField
                    label="新来源名称"
                    value={Object.hasOwn(names, item.itemId) ? names[item.itemId] : ''}
                    onChange={(event) => setNames({ ...names, [item.itemId]: event.target.value })}
                  />
                ) : null}
                {item.profiles.map((model) => (
                  <SettingsRow key={model.itemId} title={model.label}>
                    <Checkbox
                      aria-label={`导入${model.label}`}
                      disabled={!channels.includes(item.itemId)}
                      checked={selected.includes(model.itemId)}
                      onChange={(event) =>
                        setSelected(
                          event.target.checked
                            ? [...selected, model.itemId]
                            : selected.filter((id) => id !== model.itemId),
                        )
                      }
                    />
                  </SettingsRow>
                ))}
              </SettingsGroup>
            ))}
            {hasSecret ? (
              <label>
                <Checkbox
                  checked={credentials}
                  onChange={(event) => setCredentials(event.target.checked)}
                />{' '}
                我确认将所选配置的认证凭据保存到本机
              </label>
            ) : null}
            {preview.defaultRequired && defaults.length > 0 ? (
              <SelectField
                label="默认对话模型"
                value={defaultRef}
                onChange={(event) => setDefaultRef(event.target.value)}
              >
                <option value="">请明确选择</option>
                {defaults.map((one) => (
                  <option key={one.itemId} value={one.itemId}>
                    {one.label}
                  </option>
                ))}
              </SelectField>
            ) : null}
          </>
        )}
      </fieldset>
    </EditorDialog>
  );
}
