import { App, message as staticMessage, Modal, notification as staticNotification } from 'antd';
import { useEffect, type ReactNode } from 'react';

/**
 * **命令式浮层的上下文出口。**
 *
 * antd 的静态方法（`message.error`、`Modal.confirm`）各自起一棵独立的 React 树。那棵树
 * 不在 `ConfigProvider` 之下，主题算法因此不作用在它们身上：暗色档下弹出来的是一份浅色
 * 默认值——实测 `Modal.confirm` 的标题与正文是 `rgba(0,0,0,0.88)` 压在 `rgb(26,26,30)`
 * 的面上，主按钮是 antd 缺省那个 `#1677ff`，而 `message.error` 的正文同样是黑字。
 *
 * 此前是拿 CSS 去补的（`antd-message.css` / `antd-modal.css`）。那条路补得到**表面**
 * ——底、边、影都是固定的几格；补不到 antd 按 token 现算的那些色：`colorLink`、
 * `colorPrimary`、各级文本色、各语义色的图标，每一格都随主题与用户配色变，静态 CSS
 * 里根本没有对应的落点。
 *
 * 治本的形状是 antd 自己给的：根上包一次 `<App>`，它把 `message` / `modal` /
 * `notification` 的 context holder 渲染在 React 树里，于是这三样跟着 `ConfigProvider`
 * 走。**这与当初"不要每个调用点各自传一份样式"那条理由不冲突**：配置仍然只有一处，
 * 调用点改的是取哪一个实例，不是各自描一遍长相。
 *
 * ## 为什么还要这个模块级的把手
 *
 * `App.useApp()` 是 hook，只有 React 组件和别的 hook 拿得到。而仓库里出声的地方有一半
 * 不是组件：`notifyArchived` 是个普通函数、`confirmOverlay` 是命令式出口、快捷键那几条
 * 走的是事件回调。把它们全改写成 hook 等于重排一圈调用栈，收益只是换一个实例。
 *
 * 所以这里存一份绑定：`AppStatics` 挂上之后，`appMessage()` / `appModal()` /
 * `appNotification()` 交出上下文里那一份；没挂上（用例、预览页、拆出来的夹具）就退回
 * antd 的静态方法——**退化是明确的，不是报错**：主题跟不上，但提示照样弹得出来。
 */
type AppApis = ReturnType<typeof App.useApp>;

/**
 * **确认框那一格只取两边都给得出的那部分。**
 *
 * hook 版的 `modal.confirm` 交回的句柄多一个 `then`（可以 `await` 出用户点了哪个键），
 * 静态版没有。直接写成 `AppApis['modal']` 的话，退化那一路的 `Modal` 赋不进去——
 * 而这里需要的从来只有 `destroy` 与 `update`（`confirmOverlay` 用的就是这两个）。
 * 把类型收到两边的公共部分，退化路就不必假装自己有 `then`。
 */
interface ImperativeModal {
  readonly confirm: (config: Parameters<typeof Modal.confirm>[0]) => {
    destroy: () => void;
    update: (configUpdate: Parameters<ReturnType<typeof Modal.confirm>['update']>[0]) => void;
  };
}

let bound: AppApis | undefined;

/** 有上下文实例就用上下文的，没有就退回 antd 静态方法。 */
export function appMessage(): AppApis['message'] {
  return bound?.message ?? staticMessage;
}

export function appModal(): ImperativeModal {
  return bound?.modal ?? Modal;
}

export function appNotification(): AppApis['notification'] {
  return bound?.notification ?? staticNotification;
}

/**
 * **绑定写在渲染期，解绑写在卸载时。**
 *
 * 写在 `useEffect` 里的话，子树第一轮 effect 跑的时候把手还是空的——那一轮里出声的
 * 调用（开机自检、恢复会话时的报错）会静静地退回静态方法，只在冷启动那一瞬不对。
 * 赋值本身幂等，React 严格模式重复渲染不会留下第二份。
 */
function StaticsBinding(props: { readonly children: ReactNode }) {
  const apis = App.useApp();
  bound = apis;
  useEffect(() => {
    bound = apis;
    return () => {
      if (bound === apis) {
        bound = undefined;
      }
    };
  }, [apis]);
  return props.children;
}

/**
 * 包在 `ConfigProvider` 之内、业务树之外的那一层。`component={false}` 是要紧的：
 * 默认的 `<div>` 会在根上多出一个块级盒子，把已有的整屏布局挤掉一层。
 */
export function AppStatics(props: { readonly children: ReactNode }) {
  return (
    <App component={false}>
      <StaticsBinding>{props.children}</StaticsBinding>
    </App>
  );
}
