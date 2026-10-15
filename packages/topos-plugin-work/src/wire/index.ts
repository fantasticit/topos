/**
 * `@topos/plugin-work/wire`：工作项的**线上契约**，浏览器安全的窄入口。
 *
 * 只给两类消费者：本插件的运行时（生产侧），以及在硬切 C6 之前仍直接消费工作项树的
 * 界面代码（团队活动面板，design §23 / 台账 Work 行「过渡 import，C6 删除」）。
 */
export * from './events.js';
export * from './sync.js';
export * from './view.js';
