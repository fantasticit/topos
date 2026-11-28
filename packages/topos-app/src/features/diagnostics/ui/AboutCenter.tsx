import { desktopUpdateAdapter } from '@/platform/desktop/desktop-system.js';
import { useEffect, useState } from 'react';
import { ActionButton, SettingsGroup, SettingsRow, Switch } from '@topos/ui/v6.js';
import { BrandRepositoryLink } from './BrandRepositoryLink.js';
import appIcon from '../../../assets/meyli/meyli-app-icon-128.png';
import { desktopOpenerOf } from '@/platform/desktop/open-link.js';
import { BRAND_NAME, BRAND_TAGLINE } from '@/shared/lib/brand.js';
import { useSystemResource } from '../application/use-system-resource.js';
import type { AboutInfo } from '../model/system-types.js';
import type { SystemPageProps } from '../model/system-page.js';
import { DiagnosticsExportDialog } from './DiagnosticsExportDialog.js';
import {
  ComponentVersionsDialog,
  LicenseSourcesDialog,
  LogLocationsDialog,
} from './AboutDetailsDialog.js';
import { OnlineUpdateDialog } from './OnlineUpdateDialog.js';
import { useOnlineUpdate } from '../application/use-online-update.js';
import { updateStatus } from '../model/online-update.js';
import updateStyles from './online-update.module.css';
import { LogPolicySection } from './LogPolicySection.js';
import { CrashPreparationNotice } from './CrashPreparationNotice.js';
import { Notice, ResourceState, SystemDialog } from './SystemPrimitives.js';
import styles from './system-settings.module.css';

type AboutDialog = 'details' | 'components' | 'licenses' | 'locations' | 'diagnostics' | 'update';
function useNativeVersion() {
  const [version, setVersion] = useState<string>();
  useEffect(() => {
    let active = true;
    const app = (window as Window & { __TAURI__?: { app?: { getVersion(): Promise<string> } } })
      .__TAURI__?.app;
    void app?.getVersion().then(
      (value) => {
        if (active) {
          setVersion(value);
        }
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, []);
  return version;
}
export function AboutCenter(props: SystemPageProps) {
  const state = useSystemResource<AboutInfo>('about.read', {}, props.visible);
  const nativeVersion = useNativeVersion();
  const [updateAdapter] = useState(desktopUpdateAdapter);
  const update = useOnlineUpdate(props.visible, updateAdapter);
  const [dialog, setDialog] = useState<AboutDialog>();
  const version = state.data?.appVersion ?? nativeVersion;
  const desktop = desktopOpenerOf(window) !== undefined;
  const desktopVersionLabel = version ? `版本 ${version}` : '桌面版本暂不可读取';
  const close = () => setDialog(undefined);
  return (
    <div className={`${styles.page} ${styles.about} ${updateStyles.about}`}>
      <CrashPreparationNotice visible={props.visible} onPrepare={() => setDialog('diagnostics')} />
      <ResourceState {...state} retry={() => void state.reload()} />
      <SettingsGroup title="应用信息" id="diagnostics">
        <div className={updateStyles.identity}>
          <img src={appIcon} alt="" width={48} height={48} />
          <div className={updateStyles.brand}>
            <strong>{BRAND_NAME}</strong>
            <p>
              {BRAND_TAGLINE} · {desktop ? desktopVersionLabel : '网页版'}
            </p>
            <BrandRepositoryLink />
          </div>
          <ActionButton size="small" onClick={() => setDialog('details')}>
            版本与许可
          </ActionButton>
        </div>
        <SettingsRow
          title="应用更新"
          description={
            update.available ? updateStatus(update.state) : '在线更新仅在桌面应用中可用。'
          }
        >
          {update.available ? (
            <ActionButton
              size="small"
              onClick={() => {
                setDialog('update');
                if (
                  !['available', 'ready', 'downloading', 'checking'].includes(update.state.phase)
                ) {
                  void update.execute('check');
                }
              }}
            >
              {['available', 'ready', 'downloading'].includes(update.state.phase)
                ? '查看更新'
                : '检查更新'}
            </ActionButton>
          ) : null}
        </SettingsRow>
        {update.state.route === 'signed' && update.state.idleSupported ? (
          <SettingsRow
            title="空闲时自动安装更新"
            description={automaticDescription(
              update.state.route,
              update.state.idleSupported,
              update.state.phase,
            )}
          >
            <Switch
              aria-label="空闲时自动安装更新"
              checked={update.state.automatic === true && update.state.route === 'signed'}
              disabled={update.state.route !== 'signed' || !update.state.idleSupported}
              onChange={(enabled) => void update.execute('automatic', enabled)}
            />
          </SettingsRow>
        ) : null}
        {update.available ? (
          <SettingsRow
            title="接收预发布版本"
            description="开启后检查预发布版本；草稿发行始终不参与更新。"
          >
            <Switch
              aria-label="接收预发布版本"
              checked={update.state.includePrerelease === true}
              disabled={
                !update.available ||
                ['checking', 'downloading', 'installing'].includes(update.state.phase)
              }
              onChange={(enabled) => void update.execute('channel', enabled)}
            />
          </SettingsRow>
        ) : null}

        <SettingsRow
          title="后台服务版本"
          description={
            state.data
              ? `${state.data.platform} · ${state.data.architecture}`
              : '运行环境暂不可读取'
          }
        >
          <span>{state.data?.hostVersion || '不可读取'}</span>
          <ActionButton onClick={() => setDialog('components')}>查看版本</ActionButton>
        </SettingsRow>

        <LogPolicySection visible={props.visible} embedded />
        <SettingsRow title="日志位置" description="查看本机记录实际位置，不移动已有文件。">
          <ActionButton onClick={() => setDialog('locations')}>查看位置</ActionButton>
        </SettingsRow>
        <SettingsRow title="准备诊断报告" description="先选择范围并核对脱敏内容，再导出到本机。">
          <ActionButton emphasis="primary" onClick={() => setDialog('diagnostics')}>
            预览报告
          </ActionButton>
        </SettingsRow>

        <SettingsRow title="开源组件与字体" description="离线阅读实际随包许可与组件提供的声明。">
          <ActionButton onClick={() => setDialog('licenses')}>查看许可</ActionButton>
        </SettingsRow>
      </SettingsGroup>
      {props.visible && dialog === 'details' ? (
        <SystemDialog title="版本与许可" onClose={close}>
          <div className={styles.identity}>
            <img src={appIcon} alt="" width={48} height={48} />
            <strong>{BRAND_NAME}</strong>
          </div>
          <SettingsGroup title="版本信息">
            <SettingsRow title="应用版本">{desktop ? version || '不可读取' : '网页版'}</SettingsRow>
            <SettingsRow title="后台服务">{state.data?.hostVersion || '不可读取'}</SettingsRow>
          </SettingsGroup>
          <Notice>版本取当前应用与宿主的实际信息；组件详情和许可可分别核对。</Notice>
          <div className={styles.actions}>
            <ActionButton onClick={() => setDialog('components')}>运行组件</ActionButton>
            <ActionButton onClick={() => setDialog('licenses')}>阅读许可</ActionButton>
          </div>
        </SystemDialog>
      ) : null}
      {props.visible && dialog === 'components' ? (
        <ComponentVersionsDialog onClose={close} />
      ) : null}
      {props.visible && dialog === 'licenses' ? <LicenseSourcesDialog onClose={close} /> : null}
      {props.visible && dialog === 'locations' ? <LogLocationsDialog onClose={close} /> : null}
      {props.visible && dialog === 'diagnostics' ? (
        <DiagnosticsExportDialog onClose={close} />
      ) : null}
      {props.visible && dialog === 'update' ? (
        <OnlineUpdateDialog state={update.state} execute={update.execute} onClose={close} />
      ) : null}
    </div>
  );
}

function automaticDescription(
  route: string | undefined,
  supported: boolean | undefined,
  phase: string,
) {
  if (phase === 'idle' || phase === 'checking') {
    return '检查更新后可确认是否支持自动安装。';
  }
  if (route !== 'signed') {
    return '此发行使用安装包更新，需要您手动完成安装。';
  }
  return supported
    ? '更新下载完成后，电脑连续 10 分钟无操作且没有任务或未保存内容时自动安装。'
    : '此系统尚不能可靠检测空闲状态，请手动重启安装。';
}
