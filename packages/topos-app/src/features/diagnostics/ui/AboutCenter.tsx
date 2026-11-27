import { useEffect, useState } from 'react';
import { ActionButton, SettingsGroup, SettingsRow, Switch } from '@topos/ui/v6.js';
import { BrandRepositoryLink } from './BrandRepositoryLink.js';
import { ProductAvatar } from '@/shared/ui/ProductAvatar.js';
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
import { LocalUpdateDialog } from './LocalUpdateDialog.js';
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
  const [dialog, setDialog] = useState<AboutDialog>();
  const version = state.data?.appVersion ?? nativeVersion;
  const desktop = desktopOpenerOf(window) !== undefined;
  const desktopVersionLabel = version ? `版本 ${version}` : '桌面版本暂不可读取';
  const close = () => setDialog(undefined);
  return (
    <div className={`${styles.page} ${styles.about}`}>
      <CrashPreparationNotice visible={props.visible} onPrepare={() => setDialog('diagnostics')} />
      <div className={styles.identity}>
        <ProductAvatar />
        <div>
          <strong>MEYLI / {BRAND_NAME}</strong>
          <p className={styles.hint}>{BRAND_TAGLINE}</p>
          <p className={styles.hint}>{desktop ? desktopVersionLabel : '网页版'}</p>
          <BrandRepositoryLink />
        </div>
        <ActionButton onClick={() => setDialog('details')}>版本与许可</ActionButton>
      </div>
      <ResourceState {...state} retry={() => void state.reload()} />
      <SettingsGroup title="应用与运行环境" id="diagnostics">
        <SettingsRow title="应用更新" description="在线更新服务未连接，可查看本机更新准备记录。">
          <ActionButton onClick={() => setDialog('update')}>更新准备</ActionButton>
        </SettingsRow>
        <SettingsRow
          title="空闲时自动安装更新"
          description="可信验证器与安装器尚不可用，不会自动重启或停止任务。"
        >
          <Switch aria-label="空闲时自动安装更新" checked={false} disabled />
        </SettingsRow>
        <SettingsRow
          title="使用统计上报"
          description="服务未连接，当前保持关闭。本机token统计仍可使用。"
        >
          <Switch aria-label="使用统计上报" checked={false} disabled />
        </SettingsRow>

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
            <ProductAvatar />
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
      {props.visible && dialog === 'update' ? <LocalUpdateDialog onClose={close} /> : null}
    </div>
  );
}
