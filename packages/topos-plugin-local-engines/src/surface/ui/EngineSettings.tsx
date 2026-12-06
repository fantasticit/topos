/**
 * 「本机编程助手」设置一节（切片 B，design.md「切片 B 设计」）：平台把它作为一节放在「设置 →
 * 模型供应商」页正文之后（节标题由平台画，这里不再自绘标题），深链或搜索直达时是带返回的单页。
 *
 * - 首句 T1；两款引擎都待授权时首行右侧多一个「全部使用本机账号」（D-B4，一次弹窗授权两款）。
 * - 每款一行，展示态只由判据表给出（`engine-view.ts`）。
 * - 本节第一次进入视野时自动检测一次（D-B7）：已授权的跑检查；未授权的平台在启动前就拒绝，
 *   后台只按命令名查找、不执行程序。
 * - 撤销授权先确认（B-S2），完成后重新检测，焦点回到该行第一个动作。
 */
import { Button } from '@topos/ui/controls.js';
import { useCallback, useEffect, useRef, useState } from 'react';

import { EXTERNAL_ENGINES, engineCheckProfile, type ExternalEngine } from '../../engine/engines.js';
import { engineDisplayOf, SECTION_LEDE, USE_ALL_LOCAL_ACCOUNTS } from '../model/engine-view.js';
import { grantLocalAccounts, recheckEngine, revokeEngine } from '../model/engine-operations.js';
import type {
  Availability,
  ExternalAgentCatalog,
  LocalEnginesPort,
  SessionEnginePermission,
} from '../model/types.js';
import { DefaultPermissionSetting } from './DefaultPermissionSetting.js';
import { EngineRow } from './EngineRow.js';
import { RevokeDialog } from './RevokeDialog.js';
import styles from './engine-settings.module.css';

const PROFILES = EXTERNAL_ENGINES.map(engineCheckProfile);

/** 本节第一次进入视野时调一次 `onVisible`（没有 IntersectionObserver 的环境立即调）。 */
function useFirstVisible(target: React.RefObject<HTMLElement | null>, onVisible: () => void) {
  const fired = useRef(false);
  const callback = useRef(onVisible);
  callback.current = onVisible;
  useEffect(() => {
    const element = target.current;
    const fire = () => {
      if (!fired.current) {
        fired.current = true;
        callback.current();
      }
    };
    if (element === null || typeof IntersectionObserver === 'undefined') {
      fire();
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        fire();
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [target]);
}

export function EngineSettings(props: {
  readonly port: LocalEnginesPort;
  readonly initialCatalog?: Promise<ExternalAgentCatalog> | undefined;
}) {
  const { port, initialCatalog } = props;
  const [checks, setChecks] = useState<ReadonlyMap<string, Availability>>(new Map());
  const [detecting, setDetecting] = useState<ReadonlySet<string>>(new Set());
  const [revoking, setRevoking] = useState<ExternalEngine>();
  const [revokeBusy, setRevokeBusy] = useState(false);
  const [allBusy, setAllBusy] = useState(false);
  const [refocus, setRefocus] = useState<string>();
  const [defaultPermission, setDefaultPermission] = useState<SessionEnginePermission>();
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    let live = true;
    void (initialCatalog ?? port.list())
      .then((catalog) => {
        if (live) {
          setDefaultPermission(catalog.defaultPermission);
          setChecks(
            (previous) =>
              new Map([
                ...catalog.checks.map((check) => [check.profileId, check] as const),
                ...previous,
              ]),
          );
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
  const detect = useCallback(
    async (ids: readonly string[]) => {
      setDetecting((previous) => new Set([...previous, ...ids]));
      await Promise.all(
        ids.map(async (id) => {
          const result = await recheckEngine(port, id);
          setChecks((previous) => new Map(previous).set(id, result));
          setDetecting((previous) => new Set([...previous].filter((one) => one !== id)));
        }),
      );
    },
    [port],
  );
  useFirstVisible(root, () => void detect(PROFILES.map((profile) => profile.id)));
  const allWaiting =
    port.authorize !== undefined &&
    PROFILES.every(
      (profile) =>
        engineDisplayOf(checks.get(profile.id), undefined, detecting.has(profile.id)) ===
        'grant-missing',
    );
  const useAll = () => {
    setAllBusy(true);
    void grantLocalAccounts(port, PROFILES)
      .then(async (granted) => {
        // 授权后两款各自检测；一次申请失败（例如有一款找不到了）也各自重新检测，结论落到各自那一行。
        if (granted !== 'declined') {
          await detect(PROFILES.map((profile) => profile.id));
        }
      })
      .finally(() => setAllBusy(false));
  };
  const confirmRevoke = () => {
    if (revoking === undefined) {
      return;
    }
    const profile = engineCheckProfile(revoking);
    setRevokeBusy(true);
    void revokeEngine(port, profile)
      .then((result) => onChecked(profile.id, result))
      .catch(() => detect([profile.id]))
      .finally(() => {
        setRevokeBusy(false);
        setRevoking(undefined);
        // 此刻这一行还是撤销前的样子，要等它按新结论重渲后再聚焦（见下面的 effect）。
        setRefocus(revoking.id);
      });
  };
  useEffect(() => {
    if (refocus === undefined) {
      return;
    }
    root.current
      ?.querySelector<HTMLElement>(`[data-local-engine="${refocus}"] [data-local-engine-action]`)
      ?.focus();
    setRefocus(undefined);
  }, [refocus]);
  return (
    <main ref={root} className={styles.page} data-local-engines-settings="true">
      <div className={styles.lede}>
        <p>{SECTION_LEDE}</p>
        {allWaiting ? (
          <Button
            type="primary"
            data-local-engines-action="use-all"
            loading={allBusy}
            aria-busy={allBusy}
            onClick={useAll}
          >
            {USE_ALL_LOCAL_ACCOUNTS}
          </Button>
        ) : null}
      </div>
      <div className={styles.card}>
        {EXTERNAL_ENGINES.map((engine) => {
          const id = engineCheckProfile(engine).id;
          return (
            <EngineRow
              key={engine.id}
              engine={engine}
              check={checks.get(id)}
              detecting={detecting.has(id)}
              port={port}
              onChecked={onChecked}
              detect={detect}
              onRevoke={setRevoking}
            />
          );
        })}
      </div>
      <DefaultPermissionSetting port={port} saved={defaultPermission} />
      <RevokeDialog
        name={revoking?.title}
        busy={revokeBusy}
        onCancel={() => setRevoking(undefined)}
        onConfirm={confirmRevoke}
      />
    </main>
  );
}
