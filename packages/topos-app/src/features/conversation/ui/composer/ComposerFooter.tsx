/**
 * 输入框操作栏里的上下文组：**这次运行怎么装配的**——在哪个工作区、什么权限。
 *
 * 抽成一份共用组件而不是在两处各写一遍：输入框有两摆（正常输入 / 待答应答），此前
 * 两处各抄了一份工作区 + 权限。抄的代价不是啰嗦，是**漏抄不会报错**——加一格只改
 * 一处的话，另一摆下用户仍然看不见它，而没有任何一处会失败。
 *
 * **这里曾经有第三格**（团队）。它连同 `teamPicker` 这个入参一起撤了——入参从
 * `App` 一路传到这儿，而这个渲染体从来没读过它，两摆都没有。团队现在只从 `/` 选
 * （`slash-picker.ts`），用例在 `composer-team-removed.test.tsx`。
 */
import type {
  ComposerAction,
  ComposerState,
} from '@/features/conversation/model/composer/composer-state.js';
import { ComposerPermission } from '@/features/conversation/ui/composer/ComposerPermission.js';
import { ComposerWorkspace } from '@/features/conversation/ui/composer/ComposerWorkspace.js';
import styles from '@/features/conversation/ui/composer/app-composer.module.css';

export function ComposerFooter(props: {
  external?: boolean | undefined;
  workspaceId: string;
  workspaces: readonly { id: string; name: string }[];
  sandboxMode: ComposerState['sandboxMode'];
  dispatch: (action: ComposerAction) => void;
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
      {/*
       * **交给外部 Agent 那一档，这一格空着。**
       *
       * 它从前摆的是「发送即授权本次任务」——一句后果说明，被摆在这一排最重的位置上，
       * 而真正的主语（交给谁、什么范围）在下一行、更轻。授权那件事现在整条归
       * `ExternalGrantRow`（就在这一排下面），一句话说清发给谁、能动哪儿、什么时候
       * 生效、管多久。沙箱那一枚在这一档本来就不适用：外部命令行不穿本机沙箱接缝。
       */}
      {props.external ? null : (
        <ComposerPermission
          sandboxMode={props.sandboxMode}
          onChange={(sandboxMode) => {
            props.dispatch({ type: 'sandbox', sandboxMode });
          }}
        />
      )}
    </div>
  );
}
