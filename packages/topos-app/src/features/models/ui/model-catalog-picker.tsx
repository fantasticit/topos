import { Alert, Button, Checkbox, Collapse, Input, Radio, Select, Space, Tag } from 'antd';
import { ArrowsClockwise, MagnifyingGlass, Plus } from '@phosphor-icons/react';
import { useEffect, useMemo, useState } from 'react';
import { AppModal } from '../../../shared/ui/AppOverlay.js';

import styles from './model-center.module.css';
import {
  CORE_MODEL_PURPOSE_OPTIONS,
  type ModelPurposeOption,
} from '../model/model-purpose-options.js';
import {
  ProfileFields,
  emptyProfileDraft,
  validProfileDraft,
  withPurpose,
  type EditablePurpose,
  type ProfileDraft,
} from './model-profile-form.js';

export interface CatalogEntry {
  readonly id: string;
  readonly configuredCount: number;
}

export function catalogEntriesOf(raw: unknown): readonly CatalogEntry[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.flatMap((entry) => {
    if (typeof entry !== 'object' || entry === null) {
      return [];
    }
    const value = entry as Record<string, unknown>;
    return typeof value.id === 'string'
      ? [{ id: value.id, configuredCount: Number(value.configuredCount) || 0 }]
      : [];
  });
}

export function ModelCatalogPicker(props: {
  open: boolean;
  channelId: string;
  entries: readonly CatalogEntry[];
  catalogError?: string | undefined;
  catalogLoading: boolean;
  currentModelId: string | null;
  existingAliases: readonly string[];
  purposeOptions?: readonly ModelPurposeOption[] | undefined;
  onRetry: () => void;
  onClose: () => void;
  onSave: (profiles: readonly ProfileDraft[], defaultProfileIndex?: number) => Promise<void>;
}) {
  const [query, setQuery] = useState('');
  const [manualId, setManualId] = useState('');
  const [manualEntries, setManualEntries] = useState<readonly CatalogEntry[]>([]);
  const [drafts, setDrafts] = useState<Readonly<Record<string, ProfileDraft>>>({});
  const [defaultId, setDefaultId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const purposeOptions = props.purposeOptions ?? CORE_MODEL_PURPOSE_OPTIONS;
  useEffect(() => {
    if (!props.open) {
      setQuery('');
      setManualId('');
      setManualEntries([]);
      setDrafts({});
      setDefaultId(undefined);
      setSaveError('');
    }
  }, [props.open]);
  const entries = useMemo(() => {
    const merged = new Map([...props.entries, ...manualEntries].map((entry) => [entry.id, entry]));
    return [...merged.values()].filter((entry) =>
      entry.id.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
    );
  }, [manualEntries, props.entries, query]);
  const selected = Object.values(drafts);
  const aliasesUnique =
    new Set(selected.map((draft) => draft.displayName.trim())).size === selected.length &&
    selected.every((draft) => !props.existingAliases.includes(draft.displayName.trim()));
  const selectableDefaults = selected.filter(isChatDraft);
  const requiresDefault = props.currentModelId === null;
  const ready =
    selected.length > 0 &&
    selected.every(validProfileDraft) &&
    aliasesUnique &&
    (!requiresDefault ||
      (defaultId !== undefined &&
        selectableDefaults.some((one) => one.remoteModelId === defaultId)));
  const toggle = (id: string, checked: boolean) => {
    const next = { ...drafts };
    if (checked) {
      next[id] ??= emptyProfileDraft(props.channelId, id);
    } else {
      delete next[id];
      if (defaultId === id) {
        setDefaultId(undefined);
      }
    }
    setDrafts(next);
  };
  const addManual = () => {
    const id = manualId.trim();
    if (id === '') {
      return;
    }
    setManualEntries((current) => [...current, { id, configuredCount: 0 }]);
    toggle(id, true);
    setManualId('');
  };
  const save = () => {
    if (!ready) {
      return;
    }
    const defaultProfileIndex =
      defaultId === undefined
        ? undefined
        : selected.findIndex((draft) => draft.remoteModelId === defaultId);
    setBusy(true);
    setSaveError('');
    void props
      .onSave(selected, defaultProfileIndex)
      .catch((error: unknown) =>
        setSaveError(error instanceof Error ? error.message : String(error)),
      )
      .finally(() => setBusy(false));
  };
  return (
    <AppModal
      open={props.open}
      title="选择并配置模型"
      width={880}
      onCancel={props.onClose}
      footer={[
        <Button key="cancel" onClick={props.onClose}>
          取消
        </Button>,
        <Button
          key="save"
          type="primary"
          loading={busy}
          disabled={busy || !ready}
          onClick={save}
          data-model-batch-save="true"
        >
          保存所选模型
        </Button>,
      ]}
    >
      {props.catalogError === undefined ? null : (
        <Alert
          type="warning"
          showIcon
          title="无法同步模型目录"
          description={props.catalogError}
          action={
            <Button
              size="small"
              loading={props.catalogLoading}
              icon={<ArrowsClockwise size={14} />}
              onClick={props.onRetry}
            >
              重新同步
            </Button>
          }
        />
      )}
      <div className={styles.catalogTools}>
        <Input
          prefix={<MagnifyingGlass size={14} />}
          value={query}
          placeholder="搜索远端模型标识"
          onChange={(event) => setQuery(event.target.value)}
        />
        <Space.Compact>
          <Input
            data-model-manual-id="true"
            value={manualId}
            placeholder="手动输入模型标识"
            onChange={(event) => setManualId(event.target.value)}
            onPressEnter={addManual}
          />
          <Button icon={<Plus size={14} />} onClick={addManual}>
            手动添加
          </Button>
        </Space.Compact>
      </div>
      <div className={styles.catalogList} aria-busy={props.catalogLoading}>
        {props.catalogLoading ? <span>正在同步模型目录…</span> : null}
        {entries.map((entry) => (
          <Checkbox
            key={entry.id}
            data-catalog-model={entry.id}
            checked={drafts[entry.id] !== undefined}
            onChange={(event) => toggle(entry.id, event.target.checked)}
          >
            <span className={styles.remoteId}>{entry.id}</span>
            {entry.configuredCount > 0 ? <Tag>{entry.configuredCount} 个已有配置</Tag> : null}
          </Checkbox>
        ))}
      </div>
      {selected.length === 0 ? null : (
        <>
          <div className={styles.bulkBar}>
            <span>批量设置用途</span>
            <Select
              placeholder="选择用途"
              options={purposeOptions.map(({ value, label }) => ({ value, label }))}
              onChange={(purpose: EditablePurpose) => {
                setDrafts(
                  Object.fromEntries(
                    Object.entries(drafts).map(([id, draft]) => [
                      id,
                      withPurpose(draft, purpose, purposeOptions),
                    ]),
                  ),
                );
                setDefaultId(undefined);
              }}
            />
          </div>
          {!aliasesUnique ? (
            <Alert type="error" showIcon title="同一渠道内的配置别名不能重复。" />
          ) : null}
          {saveError === '' ? null : (
            <Alert
              type="error"
              showIcon
              title="无法保存所选模型"
              description={saveError}
              data-model-batch-save-error="true"
            />
          )}
          <Collapse
            items={selected.map((draft) => ({
              key: draft.remoteModelId,
              label: draft.displayName || draft.remoteModelId,
              children: (
                <ProfileFields
                  value={draft}
                  purposeOptions={purposeOptions}
                  remoteIdReadOnly
                  onChange={(next) => setDrafts({ ...drafts, [draft.remoteModelId]: next })}
                />
              ),
            }))}
          />
          {requiresDefault ? (
            <div className={styles.defaultChoice}>
              <strong>选择默认对话模型</strong>
              <p>当前尚无默认模型，请明确选择一个支持文本对话的配置。</p>
              <Radio.Group
                value={defaultId}
                onChange={(event) => setDefaultId(String(event.target.value))}
              >
                <Space orientation="vertical">
                  {selectableDefaults.map((draft) => (
                    <Radio
                      key={draft.remoteModelId}
                      value={draft.remoteModelId}
                      data-model-default-choice={draft.remoteModelId}
                    >
                      {draft.displayName}
                    </Radio>
                  ))}
                </Space>
              </Radio.Group>
            </div>
          ) : null}
        </>
      )}
    </AppModal>
  );
}

function isChatDraft(draft: ProfileDraft): boolean {
  return (
    draft.purpose === 'chat' &&
    draft.inputModalities.includes('text') &&
    draft.outputModalities.includes('text')
  );
}
