import { Alert, Tag } from 'antd';
import { Button, Switch } from '@topos/ui/controls.js';
import { ArrowUpRight } from '@phosphor-icons/react';
import { useEffect, useState, type ReactNode } from 'react';

import {
  desktopSystemState,
  requestDesktopNotificationPermission,
  setAutostart,
  type DesktopNotificationPermission,
  type DesktopSystemState,
} from '../../../platform/desktop/desktop-system.js';
import { BRAND_NAME } from '../../../shared/lib/brand.js';
import { KEEP_AWAKE_DETAIL, KEEP_AWAKE_TITLE } from '@topos/ui/shared/lib/keep-awake-copy.js';
import { UserCenter } from './UserCenter.js';
import styles from './general-center.module.css';

const INITIAL_SYSTEM: DesktopSystemState = {
  available: false,
  autostart: false,
  notificationPermission: 'unavailable',
};

const PERMISSION_LABEL: Readonly<Record<DesktopNotificationPermission, string>> = {
  granted: '已授权',
  denied: '已拒绝',
  default: '未授权',
  /**
   * **在桌面应用里、但这个平台没有"授权"这一步**（Windows 与 Linux）。
   *
   * 这一档从前写的是「当前环境不可用」，而通知在这两个平台上照发不误
   * （`notification_delivery_allowed` 在非 macOS 上一律放行）。于是每一个 Windows 与
   * Linux 用户打开这一页，都被告知一个**工作正常的功能不可用**，并且看不到任何下一步。
   */
  unavailable: '无需授权',
};

/**
 * **这个环境根本没有通知这回事**：不在桌面壳里，浏览器又没有 `Notification`
 * （`desktopSystemState` 的 `UNAVAILABLE` 那一档）。
 *
 * 与上面那个 `unavailable` 不是同一件事：那是"这个平台不需要授权，通知照发"，
 * 这是"这一行的开关无从谈起"。两者共用一个键，区别只在 `available` 上——**而
 * `available` 只许用来分辨这两句话**，不许拿去关掉浏览器那条真能用的授权路径
 * （`requestDesktopNotificationPermission` 的 `Notification.requestPermission` 分支）。
 */
const NO_DESKTOP_LABEL = '当前环境不可用';

interface GeneralCenterProps {
  readonly displayName?: string | undefined;
  readonly keepAwake: boolean;
  readonly clientNotifications: boolean;
  readonly onSaveName: (displayName: string) => void | Promise<void>;
  readonly onSaveKeepAwake?: ((enabled: boolean) => Promise<void>) | undefined;
  readonly onSaveClientNotifications?: ((enabled: boolean) => Promise<void>) | undefined;
}

export function GeneralCenter(props: GeneralCenterProps) {
  const [system, setSystem] = useState<DesktopSystemState>(INITIAL_SYSTEM);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    void desktopSystemState(window)
      .then((next) => {
        if (current) {
          setSystem(next);
        }
      })
      .catch((reason: unknown) => {
        if (current) {
          setError(messageOf(reason));
        }
      })
      .finally(() => {
        if (current) {
          setLoading(false);
        }
      });
    return () => {
      current = false;
    };
  }, []);

  const changeAutostart = async (enabled: boolean) => {
    setLoading(true);
    setError('');
    try {
      await setAutostart(window, enabled);
      setSystem(await desktopSystemState(window));
    } catch (reason) {
      setError(messageOf(reason));
    } finally {
      setLoading(false);
    }
  };

  const requestPermission = async () => {
    setLoading(true);
    setError('');
    try {
      const notificationPermission = await requestDesktopNotificationPermission(window);
      setSystem((before) => ({ ...before, notificationPermission }));
    } catch (reason) {
      setError(messageOf(reason));
    } finally {
      setLoading(false);
    }
  };

  const savePreference = async (
    writer: ((enabled: boolean) => Promise<void>) | undefined,
    enabled: boolean,
  ) => {
    if (writer === undefined) {
      return;
    }
    setLoading(true);
    setError('');
    try {
      await writer(enabled);
    } catch (reason) {
      setError(messageOf(reason));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={styles.center}>
      <UserCenter
        {...(props.displayName === undefined ? {} : { displayName: props.displayName })}
        onSaveName={props.onSaveName}
      />
      <section className={styles.section} data-general-section="background">
        <h3 className={styles.heading}>后台运行</h3>
        <div className={styles.group}>
          <SettingRow
            title={KEEP_AWAKE_TITLE}
            description={KEEP_AWAKE_DETAIL}
            control={
              <Switch
                checked={props.keepAwake}
                loading={loading}
                disabled={props.onSaveKeepAwake === undefined}
                data-keep-awake=""
                onChange={(enabled) => void savePreference(props.onSaveKeepAwake, enabled)}
              />
            }
          />
          <SettingRow
            title="开机自启"
            description={`登录电脑后自动在后台启动${BRAND_NAME}，后台任务可以继续运行。`}
            control={
              <Switch
                checked={system.autostart}
                loading={loading}
                disabled={!system.available}
                data-autostart=""
                onChange={(enabled) => void changeAutostart(enabled)}
              />
            }
          />
        </div>
      </section>
      <section className={styles.section} data-general-section="notifications">
        <h3 className={styles.heading}>通知</h3>
        <div className={styles.group}>
          <SettingRow
            title="桌面通知"
            description="任务需要处理、执行完成或失败时，通过系统通知提醒您。"
            control={
              system.notificationPermission === 'default' ? (
                <Button
                  data-notification-permission=""
                  icon={<ArrowUpRight size={15} />}
                  iconPlacement="end"
                  loading={loading}
                  onClick={() => void requestPermission()}
                >
                  去授权
                </Button>
              ) : (
                <Tag data-notification-permission="">{permissionLabel(system)}</Tag>
              )
            }
          />
          <SettingRow
            title="客户端通知"
            description="窗口在后台时，发送任务状态通知；关闭后仍可在任务列表查看进度。"
            control={
              <Switch
                checked={props.clientNotifications}
                loading={loading}
                disabled={props.onSaveClientNotifications === undefined}
                data-client-notifications=""
                onChange={(enabled) =>
                  void savePreference(props.onSaveClientNotifications, enabled)
                }
              />
            }
          />
        </div>
      </section>
      {error === '' ? null : <Alert type="error" showIcon title={error} />}
    </div>
  );
}

/**
 * 那个标签该说什么。
 *
 * 只有 `unavailable` 需要分两句：桌面壳里的 Windows / Linux 是"不需要授权"，
 * 而根本没有 `Notification` 的环境是"无从谈起"。其余各档（含浏览器里真实的
 * `granted` / `denied` / `default`）一律照实说。
 */
function permissionLabel(system: DesktopSystemState): string {
  return system.notificationPermission === 'unavailable' && !system.available
    ? NO_DESKTOP_LABEL
    : PERMISSION_LABEL[system.notificationPermission];
}

function SettingRow(props: {
  readonly title: string;
  readonly description: string;
  readonly control: ReactNode;
}) {
  return (
    <div className={styles.row}>
      <div className={styles.copy}>
        <strong>{props.title}</strong>
        <span>{props.description}</span>
      </div>
      <div className={styles.control}>{props.control}</div>
    </div>
  );
}

function messageOf(reason: unknown): string {
  const detail = reason instanceof Error ? reason.message : String(reason);
  return `系统设置更新失败：${detail}。请稍后重试。`;
}
