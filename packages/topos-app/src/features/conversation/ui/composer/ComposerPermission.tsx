import { Button } from '@topos/ui/controls.js';
import {
  ChevronDown as CaretDown,
  ChevronUp as CaretUp,
  Shield,
  ShieldAlert as ShieldWarning,
} from '@topos/ui/icons.js';
import { useState } from 'react';

import type { ComposerState } from '@/features/conversation/model/composer/composer-state.js';
import { cx } from '@/shared/lib/cx.js';
import { sandboxModeLabelOf } from '@/shared/lib/sandbox-labels.js';
import { SANDBOX_CHOICES, type SandboxChoice } from '@/shared/lib/slash.js';
import { useDismiss } from '@/shared/lib/use-dismiss.js';
import { DocumentOverlay } from '@topos/ui/shared/ui/DocumentOverlay.js';
import styles from '@/shared/ui/composer-menu.module.css';

/**
 * **唯一一档不经沙箱接缝的执行**（`topos-sandbox` D2）。
 *
 * 命令行那边它必须是用户打出来的字（`TOPOS_SANDBOX_MODE`），专家配置与插件清单
 * 里则根本声明不出来。图形界面上「打出来的字」没有对应物，等价物是**再点一次头**：
 * 一次手滑点在列表最后一项上，与"我知道我在关掉沙箱"必须区分得开。
 */
const UNRESTRICTED: SandboxChoice = 'danger-full-access';

export function ComposerPermission(props: {
  sandboxMode: ComposerState['sandboxMode'];
  onChange: (mode: ComposerState['sandboxMode']) => void;
}) {
  const [open, setOpen] = useState(false);
  /** 举着待确认的那一档。**关菜单就清掉**：举着的确认不该跨一次开合活下来。 */
  const [arming, setArming] = useState<SandboxChoice | null>(null);
  const close = (): void => {
    setOpen(false);
    setArming(null);
  };
  const root = useDismiss(open, close);
  const commit = (mode: SandboxChoice): void => {
    props.onChange(mode);
    close();
  };
  const Chevron = open ? CaretUp : CaretDown;
  const Badge = props.sandboxMode === UNRESTRICTED ? ShieldWarning : Shield;
  return (
    <div className={styles.wrap} ref={root}>
      <Button
        type="text"
        className={styles.pill ?? ''}
        data-permission-pick="true"
        title={`权限：${sandboxModeLabelOf(props.sandboxMode)}`}
        data-sandbox-mode={props.sandboxMode}
        data-sandbox-danger={props.sandboxMode === UNRESTRICTED}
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
        <span className={styles.label}>{sandboxModeLabelOf(props.sandboxMode)}</span>
        <Chevron size={14} />
      </Button>
      <DocumentOverlay anchor={root} open={open}>
        <div className={styles.panel} data-permission-menu="true">
          <p className={styles.note}>{noteOf(arming)}</p>
          <div className={styles.actions}>
            {SANDBOX_CHOICES.map((mode) => (
              <Button
                key={mode}
                type="text"
                block
                className={cx(styles.row, mode === props.sandboxMode && styles.rowActive)}
                data-sandbox-option={mode}
                data-sandbox-danger={String(mode === UNRESTRICTED)}
                onClick={() => {
                  /*
                   * 危险档**第一次点只是举起确认**，不换档。受限的两档照旧一点就换：
                   * 给它们也加一道确认，只会把这道确认训练成下意识的第二下。
                   */
                  if (mode === UNRESTRICTED) {
                    setArming(mode);
                    return;
                  }
                  commit(mode);
                }}
              >
                {sandboxModeLabelOf(mode)}
              </Button>
            ))}
          </div>
          {arming === null ? null : (
            <Button
              type="text"
              block
              danger
              className={styles.row ?? ''}
              data-sandbox-confirm={arming}
              onClick={() => {
                commit(arming);
              }}
            >
              了解风险，关闭沙箱
            </Button>
          )}
        </div>
      </DocumentOverlay>
    </div>
  );
}

function noteOf(arming: SandboxChoice | null): string {
  if (arming === UNRESTRICTED) {
    return '完全访问会让命令绕过沙箱：工作区边界不再生效，模型可以修改本机上的任何文件。';
  }
  return '当前操作在安全沙箱约束内执行，超出范围时将请求授权。';
}
