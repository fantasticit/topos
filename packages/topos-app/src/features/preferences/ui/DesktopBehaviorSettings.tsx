import {
  ActionButton,
  SelectField,
  SettingsGroup,
  SettingsRow,
  Switch,
  TextField,
} from '@topos/ui/v6.js';
import {
  usePreferenceResource,
  type PreferenceCall,
} from '../application/use-preference-resource.js';
import { PreferenceState } from './PreferenceState.js';
import styles from './preferences-v6.module.css';
import { useEffect, useState } from 'react';
import {
  readFocusGuard,
  requestSafeRestart,
  type FocusGuardState,
} from '@/platform/desktop/desktop-system.js';

interface Behavior {
  readonly privacy?: { idleEnabled: boolean; idleMinutes: number };
  readonly startup?: { page: 'resume' | 'new-task' };
  readonly windowBehavior?: { focusGuardRequested: boolean };
}
function focusDescription(focus: FocusGuardState | null) {
  if (!focus?.supported) {
    return '当前环境不支持此项窗口行为。';
  }
  return focus.requiresRestart
    ? '已保存，下次安全重启后生效。'
    : '首次点击只激活窗口，避免触发窗口内操作。';
}
export function DesktopBehaviorSettings(props: {
  call: PreferenceCall;
  visible: boolean;
  navigate: (tab: string) => void;
}) {
  const resource = usePreferenceResource<Behavior>(
    props.call,
    'desktop.behavior.read',
    {},
    props.visible,
  );
  const privacy = resource.value?.privacy ?? { idleEnabled: false, idleMinutes: 5 };
  const [focus, setFocus] = useState<FocusGuardState | null>(null);
  const [restartError, setRestartError] = useState('');
  const refreshFocus = () =>
    readFocusGuard()
      .then(setFocus)
      .catch(() => setFocus(null));
  useEffect(() => {
    if (props.visible) {
      void refreshFocus();
    }
  }, [props.visible]);
  const save = (patch: Partial<Behavior>) =>
    void resource
      .execute(async () => {
        await props.call('desktop.behavior.save', { patch });
        await refreshFocus();
      })
      .catch(() => undefined);
  return (
    <div className={styles.page}>
      <PreferenceState loading={resource.loading} error={resource.error} retry={resource.refresh} />
      {resource.value === null ? null : (
        <>
          <SettingsGroup title="窗口与任务" id="window">
            {restartError ? <p role="alert">{restartError}</p> : null}
            {focus?.requiresRestart ? (
              <SettingsRow
                title="窗口行为待生效"
                description="重启前会检查任务和未保存内容；运行中的任务可保留在后台。"
              >
                <ActionButton
                  onClick={() =>
                    void requestSafeRestart().catch(() =>
                      setRestartError('重启检查未能开始，请恢复连接后重试。'),
                    )
                  }
                >
                  安全重启
                </ActionButton>
              </SettingsRow>
            ) : null}
            <SettingsRow
              searchId="focus-guard"
              title="切回窗口时防止误触"
              description={focusDescription(focus)}
            >
              <Switch
                aria-label="切回窗口时防止误触"
                checked={resource.value.windowBehavior?.focusGuardRequested ?? false}
                disabled={!focus?.supported || resource.saving}
                onChange={(focusGuardRequested) =>
                  save({ windowBehavior: { focusGuardRequested } })
                }
              />
            </SettingsRow>
          </SettingsGroup>
          <SettingsGroup title="离开电脑时" id="privacy">
            <SettingsRow
              searchId="privacy-screen"
              title="隐私屏"
              description="遮挡本应用所有内容窗口，不改变系统锁定和安全设置。"
            >
              <ActionButton
                onClick={() => window.dispatchEvent(new Event('desktop-privacy-cover'))}
              >
                立即体验
              </ActionButton>
            </SettingsRow>
            <SettingsRow
              searchId="idle-cover"
              title="闲置时自动遮挡"
              description="仅统计本应用内的有意输入。修饰键或鼠标移动不会解除遮挡。"
            >
              <Switch
                aria-label="闲置时自动遮挡"
                checked={privacy.idleEnabled}
                disabled={resource.saving}
                onChange={(idleEnabled) => save({ privacy: { ...privacy, idleEnabled } })}
              />
            </SettingsRow>
            <SettingsRow
              searchId="idle-minutes"
              title="闲置时间"
              description="1–60 分钟。恢复遮挡的第一次操作不会传给底层内容。"
            >
              <TextField
                label="闲置分钟数"
                type="number"
                min={1}
                max={60}
                defaultValue={privacy.idleMinutes}
                key={privacy.idleMinutes}
                disabled={resource.saving}
                onBlur={(event) => {
                  const idleMinutes = Number(event.target.value);
                  if (Number.isInteger(idleMinutes) && idleMinutes >= 1 && idleMinutes <= 60) {
                    save({ privacy: { ...privacy, idleMinutes } });
                  }
                }}
              />
            </SettingsRow>
          </SettingsGroup>
          <SettingsGroup title="输入与启动页面" id="startup">
            <SettingsRow title="界面语言" description="当前版本提供简体中文。">
              <SelectField label="界面语言" value="zh-CN" disabled>
                <option value="zh-CN">简体中文</option>
              </SelectField>
            </SettingsRow>
            <SettingsRow
              searchId="startup-page"
              title="启动页面"
              description="下次打开应用时使用。现有任务和文件保持不变。"
            >
              <SelectField
                label="启动页面"
                value={resource.value.startup?.page ?? 'resume'}
                disabled={resource.saving}
                onChange={(event) =>
                  save({ startup: { page: event.target.value as 'resume' | 'new-task' } })
                }
              >
                <option value="resume">继续上次工作</option>
                <option value="new-task">新建任务</option>
              </SelectField>
            </SettingsRow>
            <SettingsRow
              searchId="send-mode"
              title="发送方式"
              description="输入法确认候选时不发送；Shift + Enter 换行。"
            >
              <ActionButton onClick={() => props.navigate('shortcuts')}>设置快捷键</ActionButton>
            </SettingsRow>
          </SettingsGroup>
        </>
      )}
    </div>
  );
}
