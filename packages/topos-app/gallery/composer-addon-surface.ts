/**
 * 整壳预览里那个合成输入框工具条浮层的界面正文（`?composerAddon=1`）。
 *
 * **走真的 `@topos/plugin-ui-api` 客户端**，而不是手写握手：焦点在这张界面里按 Esc 时，
 * 收起浮层靠的是客户端统一转发的 `surface.dismiss`——手写协议的夹具量不到这一条。
 *
 * 界面自带一个内层（「合成操作」打开）。它照 antd 对话框的做法认领 Esc：打开时才在
 * `window` 上挂监听，关自己时只调 `stopPropagation`。用来量「Esc 一次只收最内层」。
 */
import { connectPluginSurface } from '@topos/plugin-ui-api';

const action = document.querySelector<HTMLButtonElement>('[data-addon-surface-action]');
const layer = document.querySelector<HTMLElement>('[data-addon-surface-layer]');

function closeLayerOnEscape(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || layer === null) {
    return;
  }
  event.stopPropagation();
  layer.hidden = true;
  window.removeEventListener('keydown', closeLayerOnEscape);
  action?.focus();
}

action?.addEventListener('click', () => {
  if (layer === null) {
    return;
  }
  layer.hidden = false;
  window.addEventListener('keydown', closeLayerOnEscape);
  layer.querySelector<HTMLElement>('button')?.focus();
});

/*
 * 「同步」：经同一个端口再报一次进度。端口按序投递，App 一看到这次上报，此前那一下 Esc
 * 若转发过收起请求，它必然已被处理——用例拿它代替「等一会儿」。
 */
const ping = document.querySelector<HTMLButtonElement>('[data-addon-surface-ping]');

void connectPluginSurface('fixture-meter').then(async (client) => {
  ping?.addEventListener('click', () => {
    void client.report({ progress: 0.5 });
  });
  await client.report({ progress: 0.4, label: '合成计量，40%', height: 120 });
});
