/**
 * 输入框下面那一排：**这次运行怎么装配的**——在哪个工作区、什么权限。
 *
 * 抽成一份共用组件而不是在两处各写一遍：输入框有两摆（正常输入 / 待答应答），此前
 * 两处各抄了一份工作区 + 权限。抄的代价不是啰嗦，是**漏抄不会报错**——加一格只改
 * 一处的话，另一摆下用户仍然看不见它，而没有任何一处会失败。
 *
 * **这里曾经有第三格**（团队）。它连同 `teamPicker` 这个入参一起撤了——入参从
 * `App` 一路传到这儿，而这个渲染体从来没读过它，两摆都没有。团队现在只从 `/` 选
 * （`slash-picker.ts`），用例在 `composer-team-removed.test.tsx`。
 */
import type { AppAction, AppState } from './app-state.js';
import { ComposerPermission } from './ComposerPermission.js';
import { ComposerWorkspace } from './ComposerWorkspace.js';
import styles from './app-composer.module.css';

export function ComposerFooter(props: {
  workspaceId: string;
  workspaces: readonly { id: string; name: string }[];
  sandboxMode: AppState['sandboxMode'];
  dispatch: (action: AppAction) => void;
  onSelectWorkspace?: ((workspaceId: string) => void) | undefined;
  onCreateWorkspace?: ((workspaceId: string, root?: string) => void) | undefined;
  /** 在系统文件管理器里打开某个工作区的文件夹。**不给即菜单里不摆这个入口。** */
  onRevealWorkspace?: ((workspaceId: string) => void) | undefined;
}) {
  return (
    <div className={styles.footer} data-composer-footer="true">
      <ComposerWorkspace
        workspaceId={props.workspaceId}
        workspaces={props.workspaces}
        onSelect={(workspaceId) => {
          props.dispatch({ type: 'workspace', workspaceId });
          props.onSelectWorkspace?.(workspaceId);
        }}
        {...(props.onCreateWorkspace === undefined ? {} : { onCreate: props.onCreateWorkspace })}
        {...(props.onRevealWorkspace === undefined ? {} : { onReveal: props.onRevealWorkspace })}
      />
      <ComposerPermission
        sandboxMode={props.sandboxMode}
        onChange={(sandboxMode) => {
          props.dispatch({ type: 'sandbox', sandboxMode });
        }}
      />
    </div>
  );
}
