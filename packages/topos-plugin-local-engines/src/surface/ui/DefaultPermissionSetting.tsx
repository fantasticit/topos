/**
 * 「新任务的默认权限」设置项（E9 / U17 v2）：出厂缺省是「越界询问」，用户改了之后只影响之后新建的
 * 任务（已有任务的档位记在各自的会话绑定上）。
 *
 * - 四档用平台那张档名表（`sandbox-labels`），「自动」带已批准的说明；
 * - 选「完全放行」先举起确认（与输入框引擎权限菜单同一句危险说明与同一个确认按钮），确认后才保存；
 * - 保存失败回到原来的档，不谎报已改。
 */
import { Button } from '@topos/ui/controls.js';
import {
  ENGINE_PERMISSION_HINTS,
  ENGINE_UNRESTRICTED_NOTE,
  enginePermissionLabelOf,
} from '@topos/ui/shared/lib/sandbox-labels.js';
import { SESSION_ENGINE_PERMISSIONS } from '@topos/plugin-contract';
import { Select } from 'antd';
import { useEffect, useId, useState } from 'react';

import type { LocalEnginesPort, SessionEnginePermission } from '../model/types.js';
import styles from './engine-settings.module.css';

/** 出厂缺省档（与平台缺省同一档）：用户从未改过时显示它。 */
const FACTORY_DEFAULT: SessionEnginePermission = 'ask-outside';
const UNRESTRICTED: SessionEnginePermission = 'full';

/** T104 / T105（已批准）。 */
export const DEFAULT_PERMISSION_TITLE = '新任务的默认权限';
export const DEFAULT_PERMISSION_NOTE = '只影响之后新建的任务；已有任务保持各自的设置。';
/** 危险档确认按钮：与输入框引擎权限菜单同一句（既有文字）。 */
const CONFIRM_UNRESTRICTED = '了解风险，关闭沙箱';
const CANCEL = '取消';

function OptionLabel(props: { readonly level: SessionEnginePermission }) {
  const hint = ENGINE_PERMISSION_HINTS[props.level];
  return (
    <span className={styles.permissionOption} data-default-permission-option={props.level}>
      <span>{enginePermissionLabelOf(props.level)}</span>
      {hint === undefined ? null : <span className={styles.permissionHint}>{hint}</span>}
    </span>
  );
}

export function DefaultPermissionSetting(props: {
  readonly port: LocalEnginesPort;
  // 必传、可为空：目录还没回来或用户从未改过时为空。
  readonly saved: SessionEnginePermission | undefined;
}) {
  const { port } = props;
  const [value, setValue] = useState(props.saved ?? FACTORY_DEFAULT);
  const [arming, setArming] = useState(false);
  const [busy, setBusy] = useState(false);
  const titleId = useId();
  const noteId = useId();
  useEffect(() => {
    setValue(props.saved ?? FACTORY_DEFAULT);
  }, [props.saved]);
  if (port.setDefaultPermission === undefined) {
    return null;
  }
  const save = (level: SessionEnginePermission) => {
    const previous = value;
    setArming(false);
    setValue(level);
    setBusy(true);
    void port
      .setDefaultPermission?.(level)
      .then(setValue, () => setValue(previous))
      .finally(() => setBusy(false));
  };
  return (
    <div className={styles.setting} data-default-permission={value}>
      <div className={styles.settingRow}>
        <div className={styles.main}>
          <div className={styles.settingTitle} id={titleId}>
            {DEFAULT_PERMISSION_TITLE}
          </div>
          <div className={styles.message} id={noteId}>
            {DEFAULT_PERMISSION_NOTE}
          </div>
        </div>
        <Select<SessionEnginePermission>
          className={styles.permissionSelect ?? ''}
          aria-labelledby={titleId}
          aria-describedby={noteId}
          value={value}
          disabled={busy}
          popupMatchSelectWidth={false}
          labelRender={({ value: level }) =>
            enginePermissionLabelOf(level as SessionEnginePermission)
          }
          options={SESSION_ENGINE_PERMISSIONS.map((level) => ({
            value: level,
            label: <OptionLabel level={level} />,
          }))}
          onChange={(level) => {
            if (level === UNRESTRICTED) {
              // 危险档第一次只举起确认，不换档。
              setArming(true);
              return;
            }
            save(level);
          }}
        />
      </div>
      {arming ? (
        <div className={styles.confirm} data-default-permission-confirm="true" role="alert">
          <p className={styles.message}>{ENGINE_UNRESTRICTED_NOTE}</p>
          <div className={styles.confirmActions}>
            <Button data-default-permission-action="cancel" onClick={() => setArming(false)}>
              {CANCEL}
            </Button>
            <Button
              danger
              data-default-permission-action="confirm"
              onClick={() => save(UNRESTRICTED)}
            >
              {CONFIRM_UNRESTRICTED}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
