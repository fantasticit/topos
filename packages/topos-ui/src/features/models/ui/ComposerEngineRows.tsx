/**
 * 模型菜单里插件贡献的整会话引擎行（M01）与触发器上的引擎图标（M02）。
 *
 * 平台只画通用机制：行右侧的「引擎标识」= 插件清单声明的品牌图标种子 + 引擎显示名，图与名
 * 都来自数据，这里不认识任何一款引擎。查不到图标时只显示名字，不放占位图。
 */
import type { ReactNode } from 'react';
import { Bot, Check } from '../../../icons.js';
import { ActionButton } from '../../../v6.js';
import { BrandIcon } from '../../../shared/ui/BrandIcon.js';
import type { ComposerEngineModel } from '../../../platform/host/contracts/session-engine-listings.js';
import { formatTokenCount } from '../model/model-capability.js';
import { sameEngineChoice, type ModelSelection } from '../model/model-selection.js';
import styles from './composer-model.module.css';

/** 行的第二行小字：与主模型行同一种写法（有上下文就给数字，否则说未知）。 */
function engineCapabilityLabel(row: ComposerEngineModel): string {
  const capacity =
    row.contextWindow === undefined ? '上下文未知' : formatTokenCount(row.contextWindow);
  return row.thinking === true ? `${capacity} · 思考` : capacity;
}

/** 搜索与筛选：能力缺省即未知，「支持思考 / 图像输入」都不命中。 */
export function engineRowsMatching(
  rows: readonly ComposerEngineModel[],
  needle: string,
  category: string,
): readonly ComposerEngineModel[] {
  return rows.filter(
    (row) =>
      (category !== 'thinking' || row.thinking === true) &&
      (category !== 'vision' || row.inputModalities?.includes('image') === true) &&
      [row.displayName, row.sourceTitle, row.engineTitle]
        .join(' ')
        .toLocaleLowerCase()
        .includes(needle),
  );
}

export function selectedEngineRow(
  rows: readonly ComposerEngineModel[] | undefined,
  selection: ModelSelection | undefined,
): ComposerEngineModel | undefined {
  return selection?.kind === 'engine'
    ? rows?.find((row) => sameEngineChoice(row, selection))
    : undefined;
}

/** 行右侧的引擎标识：图标 + 引擎名；窄窗下名字先截断，不挤掉模型名。 */
function EngineMark({ row }: { readonly row: ComposerEngineModel }) {
  return (
    <span
      className={styles.engineMark}
      data-engine-mark={row.engineId}
      data-engine-brand={row.brandIcon ?? ''}
    >
      <BrandIcon seed={row.brandIcon} fallback={null} size={14} />
      <span className={styles.engineTitle}>{row.engineTitle}</span>
    </span>
  );
}

/**
 * 触发器的身份图标：选中引擎行时换成该引擎的图标（M02），读屏经 `aria-label` 读到引擎名；
 * 没声明图标时仍用通用图标，名字照样可读。
 */
export function EngineTriggerIcon({ row }: { readonly row: ComposerEngineModel }) {
  return (
    <span
      role="img"
      aria-label={row.engineTitle}
      className={styles.engineTriggerIcon}
      data-engine-trigger={row.engineId}
    >
      <BrandIcon seed={row.brandIcon} fallback={<Bot size={14} aria-hidden="true" />} size={14} />
    </span>
  );
}

/** 引擎行按来源归并成组；组头与模型连接组同一个样子，但不与它们合并。 */
export function EngineModelSections(props: {
  readonly rows: readonly ComposerEngineModel[];
  readonly selection: ModelSelection | undefined;
  readonly disabled: boolean;
  readonly renderSourceIcon?: ((row: ComposerEngineModel) => ReactNode) | undefined;
  /** 组头右侧的来源额度（Q01）；按组首行问一次，不给或返回空即不摆。 */
  readonly renderSourceQuota?: ((row: ComposerEngineModel) => ReactNode) | undefined;
  readonly reveal: (node: HTMLElement | null) => void;
  readonly onPick: (row: ComposerEngineModel) => void;
}) {
  const order = [...new Set(props.rows.map((row) => row.sourceId))];
  return (
    <>
      {order.map((sourceId) => {
        const entries = props.rows.filter((row) => row.sourceId === sourceId);
        const head = entries[0];
        return head === undefined ? null : (
          <section key={`engine:${sourceId}`} data-engine-source-group={sourceId}>
            <h3>
              {props.renderSourceIcon?.(head)}{' '}
              {/* 来源名先截断；右侧额度数字与条不收缩，始终完整。 */}
              <span className={styles.sourceTitle} title={head.sourceTitle}>
                {head.sourceTitle}
              </span>
              {props.renderSourceQuota?.(head)}
            </h3>
            {entries.map((row) => {
              const selected =
                props.selection?.kind === 'engine' && sameEngineChoice(row, props.selection);
              return (
                <ActionButton
                  key={`${row.owner}\u0000${row.engineId}\u0000${row.ref}`}
                  emphasis="tool"
                  block
                  className={styles.row ?? ''}
                  data-model-choice
                  data-engine-option={row.ref}
                  data-engine-owner={row.owner}
                  data-engine-id={row.engineId}
                  aria-pressed={selected}
                  title={row.displayName}
                  ref={(node) => {
                    if (selected) {
                      props.reveal(node);
                    }
                  }}
                  disabled={props.disabled}
                  onClick={() => props.onPick(row)}
                >
                  <span>
                    <span className={styles.name}>{row.displayName}</span>
                    <small>{engineCapabilityLabel(row)}</small>
                  </span>
                  {selected ? <Check size={14} /> : null}
                  <EngineMark row={row} />
                </ActionButton>
              );
            })}
          </section>
        );
      })}
    </>
  );
}
