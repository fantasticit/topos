import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { Alert, Select } from 'antd';
import { Button, Checkbox, Input } from '@topos/ui/controls.js';
import { RefreshCw as ArrowsClockwise, Search as MagnifyingGlass } from '@topos/ui/icons.js';
import { useMemo, useState } from 'react';

import {
  type CatalogCandidate,
  type ModelCatalogListing,
} from '@/platform/host/contracts/model-listings.js';
import { manualCandidate } from '@/features/models/model/model-catalog.js';
import { cx } from '../../../shared/lib/cx.js';
import {
  ESTIMATE_PREFIX,
  embeddingDetailLabel,
  formatTokenCount,
  isEstimated,
  modalityLabel,
  thinkingFactsLabel,
  thinkingSupport,
} from '../model/model-capability.js';
import { purposeLabelOf } from '../model/model-library.js';
import {
  IDLE_MODEL_PURPOSE_OPTIONS,
  type ModelPurposeOption,
} from '../model/model-purpose-options.js';
import { draftOfCandidate, uniqueAlias } from './model-candidate-draft.js';
import type { EditablePurpose, ProfileDraft } from './model-profile-form.js';
import styles from './model-center.module.css';

const CONFIRM_KEY = '__confirm';
const IDLE_KEY = '__idle';
const ALL_KEY = '__all';

interface PickGroup {
  readonly key: string;
  readonly label: string;
  readonly entries: readonly CatalogCandidate[];
}

function groupKeyOf(entry: CatalogCandidate): string {
  if (entry.purpose === undefined) {
    return CONFIRM_KEY;
  }
  return entry.hasConsumer ? entry.purpose : IDLE_KEY;
}

function byRelease(left: CatalogCandidate, right: CatalogCandidate): number {
  const order = (right.releaseDate ?? '').localeCompare(left.releaseDate ?? '');
  return order !== 0 ? order : left.id.localeCompare(right.id);
}

function groupsOf(
  entries: readonly CatalogCandidate[],
  options: readonly ModelPurposeOption[],
): readonly PickGroup[] {
  const known = options.map((option) => ({ key: option.value, label: option.label }));
  const seen = known.map((one) => one.key);
  const rest = [...new Set(entries.map(groupKeyOf))]
    .filter((key) => !seen.includes(key) && key !== CONFIRM_KEY && key !== IDLE_KEY)
    .map((key) => ({ key, label: purposeLabelOf(key, options) }));
  return [
    ...known,
    ...rest,
    { key: CONFIRM_KEY, label: '待确认' },
    { key: IDLE_KEY, label: '其他' },
  ]
    .map((group) => ({
      ...group,
      entries: [...entries.filter((entry) => groupKeyOf(entry) === group.key)].sort(byRelease),
    }))
    .filter((group) => group.entries.length > 0);
}

function subtitleOf(entry: CatalogCandidate): string {
  const parts = [
    entry.kind === 'embedding'
      ? (embeddingDetailLabel(entry.dimensions, entry.contextWindow) ?? entry.id)
      : entry.id,
    entry.releaseDate === undefined ? undefined : `${entry.releaseDate.slice(0, 7)} 发布`,
    entry.configuredCount > 0 ? `已有 ${entry.configuredCount} 个配置` : undefined,
    entry.hasConsumer ? undefined : '当前没有功能使用此类模型',
    entry.kind === 'unknown' && entry.purpose === undefined ? '模型能力待确认' : undefined,
    entry.sources.kind === 'name' ? '用途由模型名称推断' : undefined,
  ];
  return parts.filter((part) => part !== undefined).join(' · ');
}

function capacityCell(value: number | undefined, source: string | undefined): string {
  return value === undefined
    ? '—'
    : `${source === 'canonical' ? ESTIMATE_PREFIX : ''}${formatTokenCount(value)}`;
}

function thinkingCell(entry: CatalogCandidate): string {
  if (entry.thinking !== undefined) {
    return thinkingFactsLabel(entry.thinking);
  }
  return thinkingSupport(entry.thinking, entry.sources.thinking) === 'unsupported' ? '不支持' : '—';
}

function inputCell(entry: CatalogCandidate): string {
  const extra = (entry.inputModalities ?? []).filter((one) => one !== 'text');
  if (extra.length > 0) {
    return extra.map(modalityLabel).join(' · ');
  }
  return entry.inputModalities === undefined ? '—' : '文本';
}

export function ModelPickStep(props: {
  channelId: string;
  sourceLabel: string;
  catalogOnly?: boolean;
  listing: ModelCatalogListing | undefined;
  loading: boolean;
  error: string | undefined;
  currentModelName: string | undefined;
  requiresDefault: boolean;
  existingAliases: readonly string[];
  existingModelIds: readonly string[];
  purposeOptions: readonly ModelPurposeOption[];
  saveError: string;
  saving: boolean;
  canGoBack: boolean;
  onBack: () => void;
  onCancel: () => void;
  onRetry: () => void;
  onResolve: (id: string) => Promise<CatalogCandidate>;
  onSave: (profiles: readonly ProfileDraft[], defaultProfileIndex?: number) => void;
}) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState(ALL_KEY);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [purposes, setPurposes] = useState<Readonly<Record<string, EditablePurpose>>>({});
  const [manual, setManual] = useState<readonly CatalogCandidate[]>([]);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualId, setManualId] = useState('');
  const [defaultId, setDefaultId] = useState<string>();
  const [changingDefault, setChangingDefault] = useState(false);

  const entries = useMemo(() => {
    const merged = new Map(
      [...(props.listing?.entries ?? []), ...manual].map((entry) => [entry.id, entry]),
    );
    return [...merged.values()];
  }, [manual, props.listing]);
  const groups = groupsOf(entries, props.purposeOptions);
  const needle = query.trim().toLocaleLowerCase();
  const visible = groups
    .filter((group) => category === ALL_KEY || group.key === category)
    .map((group) => ({
      ...group,
      entries: group.entries.filter((entry) =>
        `${entry.id} ${entry.displayName ?? ''}`.toLocaleLowerCase().includes(needle),
      ),
    }))
    .filter((group) => group.entries.length > 0);

  const purposeOf = (entry: CatalogCandidate) => entry.purpose ?? purposes[entry.id];
  const visibleIds = visible.flatMap((group) => group.entries.map((entry) => entry.id));
  const visiblePickedCount = visibleIds.filter((id) => picked.has(id)).length;
  const existingIds = new Set(props.existingModelIds);
  const selected = entries.filter(
    (entry) => picked.has(entry.id) && entry.configuredCount === 0 && !existingIds.has(entry.id),
  );
  const undecided = selected.some((entry) => purposeOf(entry) === undefined);
  const chatChoices = selected.filter((entry) => purposeOf(entry) === 'chat');
  const defaultValid = defaultId !== undefined && chatChoices.some((one) => one.id === defaultId);
  const ready =
    selected.length > 0 && !undecided && (!props.requiresDefault || defaultValid) && !props.saving;

  const toggle = (ids: readonly string[], checked: boolean) => {
    setPicked((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (checked) {
          next.add(id);
        } else {
          next.delete(id);
        }
      }
      return next;
    });
  };
  const addManual = () => {
    const id = manualId.trim();
    if (id === '') {
      return;
    }
    toggle([id], true);
    setManualId('');
    if (entries.some((entry) => entry.id === id)) {
      return;
    }
    /* 先按未知列出，资料库答复后再替换：查询失败时用户仍可选用途继续。 */
    setManual((current) => [...current, manualCandidate(id)]);
    void props.onResolve(id).then(
      (resolved) =>
        setManual((current) => current.map((entry) => (entry.id === id ? resolved : entry))),
      () => undefined,
    );
  };
  const save = () => {
    const taken = new Set(props.existingAliases);
    const profiles = selected.map((entry) => {
      const alias = uniqueAlias(entry.displayName ?? entry.id, taken);
      taken.add(alias);
      return draftOfCandidate({
        channelId: props.channelId,
        candidate: entry,
        purpose: purposeOf(entry) as EditablePurpose,
        alias,
        options: props.purposeOptions,
        catalogVersion: props.listing?.catalogVersion,
      });
    });
    const index = defaultValid ? selected.findIndex((entry) => entry.id === defaultId) : -1;
    props.onSave(profiles, index >= 0 ? index : undefined);
  };
  const empty = !props.loading && entries.length === 0;
  return (
    <>
      <div className={styles.dialogBody}>
        {props.loading ? (
          <div className={styles.reading} aria-busy="true" data-model-catalog-loading="true">
            <span>正在连接 {props.sourceLabel} 并读取模型列表…</span>
            <WaitSkeleton />
          </div>
        ) : null}
        <ReadProblem {...props} />
        {props.loading || empty ? null : (
          <div className={styles.tools}>
            <Input
              className={styles.search ?? ''}
              aria-label="搜索模型"
              data-model-pick-search="true"
              prefix={<MagnifyingGlass size={14} aria-hidden="true" />}
              placeholder="搜索模型"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            {[{ key: ALL_KEY, label: '全部', entries }, ...groups].map((group) => (
              <Button
                key={group.key}
                size="middle"
                shape="round"
                type={category === group.key ? 'primary' : 'default'}
                aria-pressed={category === group.key}
                data-model-category={group.key}
                onClick={() => setCategory(group.key)}
              >
                {group.label} {group.entries.length}
              </Button>
            ))}
          </div>
        )}
        {props.loading || empty ? null : (
          <div className={styles.tools}>
            <Checkbox
              data-model-select-all="true"
              checked={visibleIds.length > 0 && visiblePickedCount === visibleIds.length}
              indeterminate={visiblePickedCount > 0 && visiblePickedCount < visibleIds.length}
              disabled={props.saving || visibleIds.length === 0}
              onChange={(event) => toggle(visibleIds, event.target.checked)}
            >
              全选当前结果
            </Checkbox>
            <span className={styles.hint}>已添加到当前连接的模型不会重复添加。</span>
          </div>
        )}
        {props.loading || empty ? null : (
          <div className={cx(styles.table, styles.pickTable)}>
            <div className={styles.columns} aria-hidden="true">
              <span />
              <span>模型</span>
              <span>上下文</span>
              <span>最大输出</span>
              <span>思考</span>
              <span>可接收</span>
            </div>
            {visible.map((group) => (
              <section key={group.key} data-model-pick-group={group.key}>
                <h4 className={styles.groupHead}>
                  {group.label}
                  <small>{group.entries.length}</small>
                </h4>
                {group.entries.map((entry) => (
                  <PickRow
                    key={entry.id}
                    entry={entry}
                    checked={picked.has(entry.id)}
                    purpose={purposes[entry.id]}
                    options={props.purposeOptions}
                    onToggle={(checked) => toggle([entry.id], checked)}
                    onPurpose={(value) => setPurposes({ ...purposes, [entry.id]: value })}
                  />
                ))}
              </section>
            ))}
            {visible.length === 0 ? (
              <p className={styles.hint}>未找到匹配的模型，请调整搜索条件。</p>
            ) : null}
          </div>
        )}
        {!props.catalogOnly && (manualOpen || empty) ? (
          <div className={styles.manualRow}>
            <Input
              aria-label="模型标识"
              data-model-manual-id="true"
              value={manualId}
              placeholder="输入提供商的模型标识"
              onChange={(event) => setManualId(event.target.value)}
              onPressEnter={addManual}
            />
            <Button data-model-manual-add="true" onClick={addManual}>
              添加到列表
            </Button>
          </div>
        ) : null}
        {props.saveError === '' ? null : (
          <Alert
            type="error"
            showIcon
            title="无法添加所选模型"
            description={`${props.saveError} 已保留所选模型。请根据错误提示调整后重新添加。`}
            data-model-batch-save-error="true"
          />
        )}
      </div>
      <div className={styles.dialogFooter}>
        <div className={styles.footerNote}>
          <DefaultSummary
            {...props}
            selectedCount={selected.length}
            changing={changingDefault}
            choices={chatChoices}
            defaultId={defaultValid ? defaultId : undefined}
            onChange={setDefaultId}
            onChanging={() => setChangingDefault(true)}
          />
        </div>
        {props.catalogOnly || manualOpen || empty ? null : (
          <Button type="text" data-model-manual-toggle="true" onClick={() => setManualOpen(true)}>
            手动输入模型标识
          </Button>
        )}
        {props.canGoBack ? (
          <Button disabled={props.saving} onClick={props.onBack}>
            上一步
          </Button>
        ) : null}
        <Button disabled={props.saving} data-model-dialog-cancel="true" onClick={props.onCancel}>
          取消
        </Button>
        <WaitButton
          type="primary"
          waiting={props.saving}
          disabled={!ready}
          data-model-batch-save="true"
          onClick={save}
        >
          {selected.length > 0 ? `添加 ${selected.length} 个模型` : '添加模型'}
        </WaitButton>
      </div>
    </>
  );
}

function ReadProblem(props: {
  sourceLabel: string;
  listing: ModelCatalogListing | undefined;
  error: string | undefined;
  loading: boolean;
  onRetry: () => void;
  catalogOnly?: boolean;
}) {
  const message = props.error ?? props.listing?.degraded;
  if (message === undefined || props.loading) {
    return null;
  }
  return (
    <Alert
      type="error"
      showIcon
      data-model-catalog-error="true"
      title={`无法读取 ${props.sourceLabel} 的模型列表：${message}`}
      description={props.catalogOnly ? undefined : '请重新读取列表，或输入已知的模型标识后添加。'}
      action={
        <Button
          size="small"
          icon={<ArrowsClockwise size={14} aria-hidden="true" />}
          data-model-catalog-retry="true"
          onClick={props.onRetry}
        >
          重新读取
        </Button>
      }
    />
  );
}

function DefaultSummary(props: {
  requiresDefault: boolean;
  currentModelName: string | undefined;
  selectedCount: number;
  changing: boolean;
  choices: readonly CatalogCandidate[];
  defaultId: string | undefined;
  onChange: (id: string) => void;
  onChanging: () => void;
}) {
  const count = `待添加 ${props.selectedCount} 个模型`;
  if (props.requiresDefault || props.changing) {
    return (
      <>
        <span>{count}，默认对话模型</span>
        <Select
          size="small"
          aria-label="默认对话模型"
          data-model-default-select="true"
          className={styles.defaultSelect ?? ''}
          placeholder={props.choices.length === 0 ? '请先勾选对话模型' : '请选择'}
          disabled={props.choices.length === 0}
          value={props.defaultId ?? null}
          options={props.choices.map((one) => ({
            value: one.id,
            label: one.displayName ?? one.id,
          }))}
          onChange={props.onChange}
        />
      </>
    );
  }
  return (
    <>
      <span>
        {count}，默认对话模型：{props.currentModelName}
      </span>
      <Button type="link" size="small" data-model-default-change="true" onClick={props.onChanging}>
        更改
      </Button>
    </>
  );
}

function PickRow(props: {
  entry: CatalogCandidate;
  checked: boolean;
  purpose: EditablePurpose | undefined;
  options: readonly ModelPurposeOption[];
  onToggle: (checked: boolean) => void;
  onPurpose: (purpose: EditablePurpose) => void;
}) {
  const { entry } = props;
  const name = entry.displayName ?? entry.id;
  const sources = entry.sources;
  return (
    <div className={styles.pickRow} data-catalog-row={entry.id}>
      <Checkbox
        aria-label={`选择 ${name}`}
        data-catalog-model={entry.id}
        checked={props.checked}
        onChange={(event) => props.onToggle(event.target.checked)}
      />
      <div className={styles.rowName}>
        <div className={styles.rowLinkText} title={entry.id}>
          {name}
        </div>
        <div className={styles.rowSub}>{subtitleOf(entry)}</div>
      </div>
      {entry.purpose === undefined ? (
        <Select
          size="small"
          className={styles.purposeSelect ?? ''}
          aria-label={`${name} 的用途`}
          data-model-pick-purpose={entry.id}
          placeholder="选择用途"
          value={props.purpose ?? null}
          options={[...props.options, ...IDLE_MODEL_PURPOSE_OPTIONS]
            .filter((one, index, all) => all.findIndex((x) => x.value === one.value) === index)
            .map(({ value, label }) => ({ value, label }))}
          onChange={props.onPurpose}
        />
      ) : (
        <div className={styles.facts}>
          <span
            className={cx(
              styles.factNumber,
              entry.kind !== 'embedding' && isEstimated(sources.contextWindow) && styles.estimated,
            )}
            data-label="上下文"
          >
            {capacityCell(
              entry.kind === 'embedding' ? undefined : entry.contextWindow,
              sources.contextWindow,
            )}
          </span>
          <span
            className={cx(
              styles.factNumber,
              isEstimated(sources.maxOutputTokens) && styles.estimated,
            )}
            data-label="输出"
          >
            {capacityCell(entry.maxOutputTokens, sources.maxOutputTokens)}
          </span>
          <span className={styles.fact} data-label="思考">
            {thinkingCell(entry)}
          </span>
          <span className={styles.factDim} data-label="可接收">
            {inputCell(entry)}
          </span>
        </div>
      )}
    </div>
  );
}
