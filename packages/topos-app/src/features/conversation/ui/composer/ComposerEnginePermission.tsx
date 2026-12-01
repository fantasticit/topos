/**
 * **选中整会话执行引擎时的权限菜单：四档**（获批 P01/P02、S02/S10）。
 *
 * 与主模型那一路的三档沙箱菜单（`ComposerPermission`）是两套档位，各用各的组件：那一份保持
 * 原样，这一份只在这一句选中了引擎行时由底栏换上。共用的是外观（菜单样式表）与两条规矩：
 * 点外面就关、唯一不受约束的那一档要再点一次头。
 *
 * - 行上没声明的档只禁用，不加说明（用户裁决）；禁用档退出键盘顺序、不响应点击。
 * - 「自动」一行在档名下方带说明（N06），其余三档不摆说明。
 * - 未举起确认时不摆总体说明：三档菜单那句「超出范围时将请求授权」在引擎会话里暂不成立。
 */
import { Button } from '@topos/ui/controls.js';
import {
  ChevronDown as CaretDown,
  ChevronUp as CaretUp,
  Shield,
  ShieldAlert as ShieldWarning,
} from '@topos/ui/icons.js';
import { DocumentOverlay } from '@topos/ui/shared/ui/DocumentOverlay.js';
import { useLayoutEffect, useState, type ReactNode } from 'react';
import type { SessionEnginePermission } from '@topos/plugin-contract';

import {
  ENGINE_PERMISSION_UNRESTRICTED,
  enginePermissionRows,
  horizontalShiftOf,
} from '@/features/conversation/model/composer/engine-permission.js';
import { cx } from '@/shared/lib/cx.js';
import { useCeilingAwareHeight } from '@/shared/lib/menu-float.js';
import {
  ENGINE_PERMISSION_HINTS,
  ENGINE_UNRESTRICTED_NOTE,
  enginePermissionLabelOf,
} from '@/shared/lib/sandbox-labels.js';
import { useDismiss } from '@/shared/lib/use-dismiss.js';
import menu from '@/shared/ui/composer-menu.module.css';
import styles from './engine-permission.module.css';

export function ComposerEnginePermission(props: {
  value: SessionEnginePermission | undefined;
  levels?: readonly SessionEnginePermission[] | undefined;
  onChange: (level: SessionEnginePermission) => void;
}) {
  const [open, setOpen] = useState(false);
  /** 举着待确认的那一档。**关菜单就清掉**：举着的确认不该跨一次开合活下来。 */
  const [arming, setArming] = useState(false);
  const close = (): void => {
    setOpen(false);
    setArming(false);
  };
  const root = useDismiss(open, close);
  const commit = (level: SessionEnginePermission): void => {
    props.onChange(level);
    close();
  };
  const danger = props.value === ENGINE_PERMISSION_UNRESTRICTED;
  const label = props.value === undefined ? '' : enginePermissionLabelOf(props.value);
  const Chevron = open ? CaretUp : CaretDown;
  const Badge = danger ? ShieldWarning : Shield;
  return (
    <div className={menu.wrap} ref={root}>
      <Button
        type="text"
        className={menu.pill ?? ''}
        data-permission-pick="true"
        title={`权限：${label}`}
        data-engine-permission={props.value ?? ''}
        data-permission-danger={danger}
        aria-expanded={open}
        onClick={() => {
          if (open) {
            close();
            return;
          }
          setOpen(true);
        }}
      >
        <Badge size={14} />
        <span className={menu.label}>{label}</span>
        <Chevron size={14} />
      </Button>
      <DocumentOverlay anchor={root} open={open}>
        <EnginePermissionPanel>
          <div className={styles.options}>
            {enginePermissionRows(props.levels).map(({ level, disabled }) => (
              <Button
                key={level}
                type="text"
                block
                disabled={disabled}
                className={cx(menu.row, styles.option, level === props.value && menu.rowActive)}
                data-engine-permission-option={level}
                data-permission-danger={String(level === ENGINE_PERMISSION_UNRESTRICTED)}
                aria-current={level === props.value ? 'true' : undefined}
                onClick={() => {
                  /*
                   * 危险档**第一次点只是举起确认**，不换档；受限档一点就换。与三档菜单同一条规矩，
                   * 理由见 `ComposerPermission`。
                   */
                  if (level === ENGINE_PERMISSION_UNRESTRICTED) {
                    setArming(true);
                    return;
                  }
                  commit(level);
                }}
              >
                <span className={styles.copy}>
                  <span>{enginePermissionLabelOf(level)}</span>
                  {ENGINE_PERMISSION_HINTS[level] === undefined ? null : (
                    <span className={styles.hint} data-engine-permission-hint="true">
                      {ENGINE_PERMISSION_HINTS[level]}
                    </span>
                  )}
                </span>
              </Button>
            ))}
          </div>
          {arming ? (
            <>
              <p className={cx(menu.note, styles.note)} data-engine-permission-note="true">
                {ENGINE_UNRESTRICTED_NOTE}
              </p>
              <Button
                type="text"
                block
                danger
                className={cx(menu.row, styles.confirm)}
                data-engine-permission-confirm={ENGINE_PERMISSION_UNRESTRICTED}
                onClick={() => {
                  commit(ENGINE_PERMISSION_UNRESTRICTED);
                }}
              >
                了解风险，关闭沙箱
              </Button>
            </>
          ) : null}
        </EnginePermissionPanel>
      </DocumentOverlay>
    </div>
  );
}

/**
 * 面板本身：**挂进浮层容器那一刻量一次**，横向避让视口、纵向收在头顶剩下的空间里。
 *
 * 量在子组件里而不是外层：浮层容器建好之前内容先以隐藏态进文档，建好后整块重挂到定位容器，
 * 子组件的挂载正好落在「位置已经对了」的那一刻。窗口尺寸变了再量。
 */
function EnginePermissionPanel(props: { children: ReactNode }) {
  const { ref, maxHeight } = useCeilingAwareHeight<HTMLDivElement>();
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    const node = ref.current;
    if (node === null) {
      return;
    }
    const measure = (): void => {
      const host = node.closest('[data-document-overlay]') ?? node.parentElement;
      const left = host?.getBoundingClientRect().left ?? 0;
      setShift(horizontalShiftOf({ left, width: node.offsetWidth }, window.innerWidth));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('resize', measure);
    };
  }, [ref]);
  return (
    <div
      ref={ref}
      className={cx(menu.panel, styles.panel)}
      data-permission-menu="true"
      data-engine-permission-menu="true"
      style={{ left: shift, ...(maxHeight === undefined ? {} : { maxHeight }) }}
    >
      {props.children}
    </div>
  );
}
