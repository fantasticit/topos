/**
 * 设置页里一款引擎的一行：品牌图标、名称、状态区（`EngineStatus`），行右至多一个主按钮。展示态由
 * 判据表（`engine-view.ts`）唯一给出，这里只把动作接到共用的引擎动作上。动作完成后焦点回到这一行
 * 的第一个动作，不丢焦点。
 */
import { Button } from '@topos/ui/controls.js';
import { useEffect, useRef, useState } from 'react';

import type { ExternalEngine } from '../../engine/engines.js';
import { engineCheckProfile } from '../../engine/engines.js';
import {
  ENGINE_ACTION_LABELS,
  ENGINE_VIEWS,
  engineCommandOf,
  engineDisplayOf,
  reasonOf,
  type EngineAction,
} from '../model/engine-view.js';
import type { Availability, LocalEnginesPort } from '../model/types.js';
import { engineActionWork } from '../shared/engine-action.js';
import { EXTERNAL_PROVIDER_ICONS } from '../shared/provider-brand-icons.js';
import { ProviderIcon } from '../shared/ProviderIcon.js';
import { useEngineLogin } from '../shared/use-engine-login.js';
import { EngineCommandBlock } from './EngineCommandBlock.js';
import { EngineStatus } from './EngineStatus.js';
import styles from './engine-settings.module.css';

/** 主按钮（每行至多一个）；「撤销授权」是文字按钮。 */
const PRIMARY: ReadonlySet<EngineAction> = new Set(['use-local-account', 'reauthorize', 'login']);

function buttonTypeOf(action: EngineAction): 'primary' | 'text' | 'default' {
  if (PRIMARY.has(action)) {
    return 'primary';
  }
  return action === 'revoke' ? 'text' : 'default';
}

export interface EngineRowHandlers {
  readonly onChecked: (id: string, check: Availability) => void;
  readonly detect: (ids: readonly string[]) => Promise<void>;
  readonly onRevoke: (engine: ExternalEngine) => void;
}

function useFocusAfter(row: React.RefObject<HTMLDivElement | null>, token: unknown) {
  const armed = useRef(false);
  useEffect(() => {
    if (armed.current) {
      armed.current = false;
      row.current?.querySelector<HTMLElement>('[data-local-engine-action]')?.focus();
    }
  }, [row, token]);
  return () => {
    armed.current = true;
  };
}

export function EngineRow(
  props: EngineRowHandlers & {
    readonly engine: ExternalEngine;
    // 必传、可为空：还没有检测结论时显式给 undefined，调用方不能漏传。
    readonly check: Availability | undefined;
    readonly detecting: boolean;
    readonly port: LocalEnginesPort;
  },
) {
  const { engine, check, detecting, port } = props;
  const profile = engineCheckProfile(engine);
  const [busy, setBusy] = useState<EngineAction>();
  const login = useEngineLogin(port, profile, () => void props.detect([profile.id]));
  const display = engineDisplayOf(check, login.progress, detecting);
  const row = useRef<HTMLDivElement>(null);
  const focusAfter = useFocusAfter(row, display);
  const subject = { name: engine.title, provider: engine.provider };
  const view = display === undefined ? undefined : ENGINE_VIEWS[display];
  const commandText =
    view?.command === undefined ? undefined : engineCommandOf(engine.provider, view.command);
  const command =
    view?.command === undefined || commandText === undefined
      ? undefined
      : { kind: view.command, text: commandText };
  const run = (action: EngineAction, work: () => Promise<void>) => {
    if (busy !== undefined) {
      return;
    }
    setBusy(action);
    focusAfter();
    void work().finally(() => setBusy(undefined));
  };
  const perform = (action: EngineAction) => {
    if (action === 'revoke') {
      props.onRevoke(engine);
      return;
    }
    run(
      action,
      engineActionWork(action, {
        port,
        profile,
        login,
        recheck: () => props.detect([profile.id]),
        onChecked: (next) => props.onChecked(profile.id, next),
      }),
    );
  };
  const loginBusy = login.starting || login.progress?.phase === 'starting';
  return (
    <div
      ref={row}
      className={styles.row}
      data-local-engine={engine.id}
      data-local-engine-state={check?.state}
    >
      <span className={styles.icon} aria-hidden="true">
        <ProviderIcon icon={EXTERNAL_PROVIDER_ICONS[engine.provider]} size={20} />
      </span>
      <div className={styles.main}>
        <div className={styles.name}>{engine.title}</div>
        <EngineStatus
          display={display}
          message={view?.message?.(subject)}
          version={check?.version}
          reason={
            display === undefined ? undefined : reasonOf(display, subject, check, login.progress)
          }
          guideUrl={check?.guideUrl}
          onGuide={port.openGuide === undefined ? undefined : (url) => void port.openGuide?.(url)}
        />
        {command === undefined ? null : (
          <EngineCommandBlock kind={command.kind} text={command.text} />
        )}
      </div>
      <div className={styles.actions}>
        {(view?.actions ?? []).map((action) => {
          const pending = busy === action || (action === 'login' && loginBusy);
          return (
            <Button
              key={action}
              data-local-engine-action={action}
              type={buttonTypeOf(action)}
              loading={pending}
              aria-busy={pending}
              disabled={busy !== undefined && busy !== action}
              onClick={() => perform(action)}
            >
              {ENGINE_ACTION_LABELS[action]}
            </Button>
          );
        })}
      </div>
    </div>
  );
}
