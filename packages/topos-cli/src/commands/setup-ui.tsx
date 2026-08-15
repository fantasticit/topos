/**
 * 向导的生产实现：把 `SetupWizard` 挂到 ink 上，收满六格再交回去。
 *
 * 它是 `commands/` 里唯一认识 ink 的文件之一（另一处是 `tui.tsx`），
 * 理由与那边相同：`render()` 会去摸真实的 stdout 与 raw mode，而命令层的
 * 其余逻辑（写盘、退出码、"没终端就别问"）不该因此只能在 TTY 下被测。
 *
 * **状态机在 `setup.ts`，不在这里。** 本文件只做三件事：画、把提交交给 `advance`、
 * 收满了就 resolve。校验规则若在这里再写一遍，非交互路径与交互路径迟早各说各话。
 */
import { render } from 'ink';

import { SetupWizard } from '../render/setup-wizard.js';

import { INK_ONESHOT_RENDER_OPTIONS } from './ink-options.js';
import { advance, initialSetupState, isComplete, type WizardRunner } from './setup.js';
import type { SetupState, SetupValues } from './setup.js';

/**
 * 敲键盘的那一方接上真终端。
 *
 * **不处理 Ctrl+C**：ink 缺省会在 Ctrl+C 时卸载并让进程退出，那正是"放弃"
 * 该有的样子。自己接管它，就得再回答一遍"按下之后配置该不该留一半"，
 * 而那个问题在这里只有一个答案，且已经由缺省行为给出了。
 */
export const inkWizardRunner: WizardRunner = async (fields, context) =>
  new Promise<SetupValues | undefined>((resolve) => {
    let state: SetupState = initialSetupState(context.defaults);
    let settled = false;

    const finish = (values: SetupValues | undefined): void => {
      if (settled) {
        return;
      }
      settled = true;
      instance.unmount();
      resolve(values);
    };

    const draw = (): void => {
      instance.rerender(
        <SetupWizard
          fields={fields}
          defaults={context.defaults as unknown as Readonly<Record<string, string>>}
          index={state.index}
          values={state.values as unknown as Readonly<Record<string, string>>}
          ascii={context.ascii}
          onSubmit={onSubmit}
          {...(state.error === undefined ? {} : { error: state.error })}
        />,
      );
    };

    function onSubmit(text: string): void {
      state = advance(state, text);
      if (isComplete(state)) {
        finish(state.values);
        return;
      }
      draw();
    }

    const instance = render(
      <SetupWizard
        fields={fields}
        defaults={context.defaults as unknown as Readonly<Record<string, string>>}
        index={0}
        values={{}}
        ascii={context.ascii}
        onSubmit={onSubmit}
      />,
      { ...INK_ONESHOT_RENDER_OPTIONS },
    );

    // 用户按下 Ctrl+C：ink 卸载，`waitUntilExit` 落定，这里当作放弃。
    void instance.waitUntilExit().then(() => {
      finish(undefined);
    });
  });
