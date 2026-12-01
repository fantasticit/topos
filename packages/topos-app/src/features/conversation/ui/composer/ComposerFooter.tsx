/**
 * 输入框操作栏里的上下文组：**这次运行怎么装配的**——在哪个工作区、什么权限。
 *
 * 抽成一份共用组件而不是在两处各写一遍：输入框有两摆（正常输入 / 待答应答），此前
 * 两处各抄了一份工作区 + 权限。抄的代价不是啰嗦，是**漏抄不会报错**——加一格只改
 * 一处的话，另一摆下用户仍然看不见它，而没有任何一处会失败。
 *
 * **这里曾经有第三格**（召唤一组）。它连同对应的入参一起撤了——入参从 `App` 一路传到这儿，
 * 而这个渲染体从来没读过它，两摆都没有。召唤现在只从 `/` 与 `+` 选（`slash-picker.ts`）。
 */
import type {
  ComposerAction,
  ComposerState,
} from '@/features/conversation/model/composer/composer-state.js';
import { ComposerEnginePermission } from '@/features/conversation/ui/composer/ComposerEnginePermission.js';
import { ComposerPermission } from '@/features/conversation/ui/composer/ComposerPermission.js';
import { useComposerEnginePermission } from '@/features/conversation/ui/composer/engine-permission-context.js';
import styles from '@/features/conversation/ui/composer/app-composer.module.css';

export function ComposerFooter(props: {
  /** 这一句交给插件：沙箱档位不适用，不摆。 */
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
      {/*
       * **交给插件收件人那一档，这一格空着。**
       *
       * 这一句交给插件（草稿开头有收件人，或会话归插件处理）时，本机沙箱档位只管主模型那一路，
       * 不适用；授权与范围由收件人所属插件在输入框底部那一行自己说（design §23.15 v2 修订·偏差 2）。
       *
       * 这一句选中了整会话执行引擎时换成引擎的四档（P1-d）；主模型那一路仍是三档沙箱菜单。
       */}
      {props.external ? null : (
        <PermissionPick sandboxMode={props.sandboxMode} dispatch={props.dispatch} />
      )}
    </div>
  );
}

function PermissionPick(props: {
  sandboxMode: ComposerState['sandboxMode'];
  dispatch: (action: ComposerAction) => void;
}) {
  const engine = useComposerEnginePermission();
  if (engine !== undefined) {
    return (
      <ComposerEnginePermission
        value={engine.value}
        levels={engine.levels}
        onChange={engine.onChange}
      />
    );
  }
  return (
    <ComposerPermission
      sandboxMode={props.sandboxMode}
      onChange={(sandboxMode) => {
        props.dispatch({ type: 'sandbox', sandboxMode });
      }}
    />
  );
}
