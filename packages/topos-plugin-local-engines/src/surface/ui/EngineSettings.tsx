/**
 * 「本机编程助手」设置页（初稿 v1，2026-12-02 批准）：一张卡片两行（Codex、Claude Code），每行
 * 品牌图标、名称、状态词＋版本；按钮只有「重新检测」，需要程序授权时多一个「授权运行」。
 * 不加任何说明句；还没有检查结论的引擎不摆状态（缺省态不摆标记）。
 *
 * - 重新检测：直接按已有授权检查一次，不弹授权。
 * - 授权运行：经平台确认列模型与检查所用的那份进程授权，确认后再检查一次。
 */
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@topos/ui/controls.js';

import { EXTERNAL_ENGINES, engineCheckProfile, type ExternalEngine } from '../../engine/engines.js';
import { previewFailure } from '../entries/use-grant-recovery.js';
import { RECOVERY_ACTION_LABELS } from '../model/recovery.js';
import {
  AVAILABILITY_LABELS,
  type Availability,
  type ExternalAgentCatalog,
  type LocalEnginesPort,
} from '../model/types.js';
import { EXTERNAL_PROVIDER_ICONS } from '../shared/provider-brand-icons.js';
import { ProviderIcon } from '../shared/ProviderIcon.js';
import styles from './engine-settings.module.css';

type Operation = 'recheck' | 'authorize-run';

function EngineRow(props: {
  readonly engine: ExternalEngine;
  readonly check: Availability | undefined;
  readonly port: LocalEnginesPort;
  readonly onChecked: (id: string, check: Availability) => void;
}) {
  const { engine, check, port, onChecked } = props;
  const profile = engineCheckProfile(engine);
  const [busy, setBusy] = useState<Operation>();
  const perform = (operation: Operation) => {
    if (busy !== undefined) {
      return;
    }
    setBusy(operation);
    void (async () => {
      if (operation === 'authorize-run' && port.authorize !== undefined) {
        try {
          if (!(await port.authorize(profile))) {
            return;
          }
        } catch (error) {
          onChecked(profile.id, previewFailure(error));
          return;
        }
      }
      onChecked(profile.id, await port.check(profile.id));
    })()
      .catch(() =>
        onChecked(profile.id, { state: 'check-failed', cause: 'unknown', checkedAt: Date.now() }),
      )
      .finally(() => setBusy(undefined));
  };
  const needsGrant = check?.state === 'permission-required' && port.authorize !== undefined;
  return (
    <div
      className={styles.row}
      data-local-engine={engine.id}
      data-local-engine-state={check?.state}
    >
      <span className={styles.icon} aria-hidden="true">
        <ProviderIcon icon={EXTERNAL_PROVIDER_ICONS[engine.provider]} size={20} />
      </span>
      <div className={styles.main}>
        <div className={styles.name}>{engine.title}</div>
        {check === undefined ? null : (
          <div className={styles.meta}>
            <span
              className={`${styles.state} ${check.state === 'ready' ? styles.ok : styles.warn}`}
            >
              <span className={styles.dot} aria-hidden="true" />
              {AVAILABILITY_LABELS[check.state]}
            </span>
            {check.version === undefined ? null : <span>{check.version}</span>}
          </div>
        )}
      </div>
      <div className={styles.actions}>
        <Button
          data-local-engine-action="recheck"
          loading={busy === 'recheck'}
          aria-busy={busy === 'recheck'}
          disabled={busy !== undefined && busy !== 'recheck'}
          onClick={() => perform('recheck')}
        >
          {RECOVERY_ACTION_LABELS.recheck}
        </Button>
        {needsGrant ? (
          <Button
            type="primary"
            data-local-engine-action="authorize-run"
            loading={busy === 'authorize-run'}
            aria-busy={busy === 'authorize-run'}
            disabled={busy !== undefined && busy !== 'authorize-run'}
            onClick={() => perform('authorize-run')}
          >
            {RECOVERY_ACTION_LABELS['authorize-run']}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function EngineSettings(props: {
  readonly port: LocalEnginesPort;
  readonly initialCatalog?: Promise<ExternalAgentCatalog> | undefined;
}) {
  const { port, initialCatalog } = props;
  const [checks, setChecks] = useState<ReadonlyMap<string, Availability>>(new Map());
  useEffect(() => {
    let live = true;
    void (initialCatalog ?? port.list())
      .then((catalog) => {
        if (live) {
          setChecks(new Map(catalog.checks.map((check) => [check.profileId, check])));
        }
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [port, initialCatalog]);
  const onChecked = useCallback((id: string, check: Availability) => {
    setChecks((previous) => new Map(previous).set(id, check));
  }, []);
  return (
    <main className={styles.page} data-local-engines-settings="true">
      <h1 className={styles.title}>本机编程助手</h1>
      <div className={styles.card}>
        {EXTERNAL_ENGINES.map((engine) => (
          <EngineRow
            key={engine.id}
            engine={engine}
            check={checks.get(engineCheckProfile(engine).id)}
            port={port}
            onChecked={onChecked}
          />
        ))}
      </div>
    </main>
  );
}
