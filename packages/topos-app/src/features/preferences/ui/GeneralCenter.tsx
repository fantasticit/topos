import { useHomeSuggestions } from '../application/use-home-suggestions.js';
import { Alert } from 'antd';
import { CircleAlert } from '@topos/ui/icons.js';
import { ActionButton as Button, Switch, SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { useEffect, useState } from 'react';

import {
  desktopSystemState,
  openNotificationSettings,
  requestDesktopNotificationPermission,
  setAutostart,
  type DesktopNotificationPermission,
  type DesktopSystemState,
} from '../../../platform/desktop/desktop-system.js';
import { BRAND_NAME } from '../../../shared/lib/brand.js';
import { KEEP_AWAKE_DETAIL, KEEP_AWAKE_TITLE } from '@topos/ui/shared/lib/keep-awake-copy.js';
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
  const homeSuggestions = useHomeSuggestions();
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

  let permissionAction = (
    <span className={styles.permissionStatus}>
      {system.notificationPermission === 'denied' ? (
        <CircleAlert size={14} aria-hidden="true" />
      ) : null}
      {permissionLabel(system)}
    </span>
  );
  if (system.notificationPermission === 'default') {
    permissionAction = (
      <Button loading={loading} onClick={() => void requestPermission()}>
        去授权
      </Button>
    );
  } else if (system.notificationPermission === 'denied' && system.available) {
    permissionAction = (
      <span className={styles.permissionStatus}>
        <CircleAlert size={14} aria-hidden="true" />
        <span>通知权限未开启</span>
        <Button
          aria-label="打开系统通知设置"
          emphasis="tool"
          onClick={() =>
            void openNotificationSettings(window).catch(() =>
              setError('无法打开系统通知设置，请在系统设置中开启应用通知权限。'),
            )
          }
        >
          去设置
        </Button>
      </span>
    );
  }
  return (
    <div className={styles.center}>
      <SettingsGroup title="通知" id="notifications">
        <SettingsRow
          title="系统通知"
          description="任务完成、失败或需要确认时提醒。窗口在前台时保留页内反馈。"
        >
          {permissionAction}
        </SettingsRow>
        <SettingsRow
          title="任务通知"
          description="窗口在后台时发送任务状态通知。关闭后仍可在任务列表查看进度。"
        >
          <Switch
            aria-label="任务通知"
            checked={props.clientNotifications}
            loading={loading}
            disabled={props.onSaveClientNotifications === undefined}
            onChange={(value) => void savePreference(props.onSaveClientNotifications, value)}
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="应用行为" id="behavior">
        <SettingsRow title="首页建议" description="在首页显示本机提示模板，可随时隐藏或恢复。">
          <Switch
            aria-label="首页建议"
            checked={!homeSuggestions.hidden}
            onChange={(enabled) => {
              try {
                homeSuggestions.setHidden(!enabled);
                setError('');
              } catch {
                setError('显示偏好未能保存，请检查本机存储权限后重试。');
              }
            }}
          />
        </SettingsRow>
        <SettingsRow
          title="登录后自动启动"
          description={
            system.available
              ? `登录本机后打开${BRAND_NAME}。`
              : '当前环境未提供登录项控制，请在桌面应用中设置。'
          }
        >
          <Switch
            aria-label="登录后自动启动"
            checked={system.autostart}
            loading={loading}
            disabled={!system.available}
            onChange={(value) => void changeAutostart(value)}
          />
        </SettingsRow>
        <SettingsRow title={KEEP_AWAKE_TITLE} description={KEEP_AWAKE_DETAIL}>
          <Switch
            aria-label={KEEP_AWAKE_TITLE}
            checked={props.keepAwake}
            loading={loading}
            disabled={props.onSaveKeepAwake === undefined}
            onChange={(value) => void savePreference(props.onSaveKeepAwake, value)}
          />
        </SettingsRow>
      </SettingsGroup>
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
  if (system.notificationPermission === 'denied' && !system.available) {
    return '通知已被拒绝，请在浏览器的网站设置中允许通知。';
  }
  return system.notificationPermission === 'unavailable' && !system.available
    ? NO_DESKTOP_LABEL
    : PERMISSION_LABEL[system.notificationPermission];
}

function messageOf(_reason: unknown): string {
  return '系统设置更新失败，当前系统状态无法确认。请重新打开本页核对后重试。';
}
