import { migrateDesktopBindings, loadAppShortcuts } from '@/features/preferences/data/index.js';
import type { HostBridge } from '@topos/ui/rpc.js';
const initializeBindings = (bridge: HostBridge) =>
  migrateDesktopBindings((method, params) => bridge.call(method, params), loadAppShortcuts());
import { PreferenceRuntime } from '@/features/preferences/index.js';
import { StartupCurtainGate, startupCurtainReady } from '@/app/bootstrap/StartupCurtain.js';
import { NativeWindowControls } from '@/app/shell/WindowControls.js';

type RuntimeProps = Parameters<typeof PreferenceRuntime>[0];
/** 窗口级偏好与首帧门禁在同一处挂载，避免继续扩张工作区组合根。 */
export function WorkspacePreferences(
  props: Omit<RuntimeProps, 'appearance' | 'initializeBindings'> & {
    state: RuntimeProps['appearance'];
    live: Parameters<typeof startupCurtainReady>[0];
  },
) {
  return (
    <>
      <NativeWindowControls />
      <StartupCurtainGate ready={startupCurtainReady(props.live)} />
      <PreferenceRuntime
        initializeBindings={initializeBindings}
        bridge={props.bridge}
        appearance={props.state}
        dispatch={props.dispatch}
        onNew={props.onNew}
      />
    </>
  );
}
