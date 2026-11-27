import { PreferenceRuntime } from '@/features/preferences/ui/PreferenceRuntime.js';
import { StartupCurtainGate, startupCurtainReady } from '@/app/bootstrap/StartupCurtain.js';
import { NativeWindowControls } from '@/app/shell/WindowControls.js';

type RuntimeProps = Parameters<typeof PreferenceRuntime>[0];
/** 窗口级偏好与首帧门禁在同一处挂载，避免继续扩张工作区组合根。 */
export function WorkspacePreferences(
  props: Omit<RuntimeProps, 'appearance'> & {
    state: RuntimeProps['appearance'];
    live: Parameters<typeof startupCurtainReady>[0];
  },
) {
  return (
    <>
      <NativeWindowControls />
      <StartupCurtainGate ready={startupCurtainReady(props.live)} />
      <PreferenceRuntime
        bridge={props.bridge}
        appearance={props.state}
        dispatch={props.dispatch}
        onNew={props.onNew}
      />
    </>
  );
}
