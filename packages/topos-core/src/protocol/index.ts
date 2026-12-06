/**
 * `@topos/core/protocol` —— 零运行时依赖的协议子模块。
 *
 * 这里只有类型与纯函数。不 import 任何 `node:` 内置、不碰 Buffer、不读环境变量，
 * 因此浏览器可以直接引入它，而不需要给运行时打 polyfill。
 * 该约束由 ESLint（no-restricted-imports）与静态扫描测试双重强制。
 */
export * from './events.js';
export * from './plugin-event.js';
export * from './derived-session.js';
export * from './presentation.js';
export * from './speech.js';
export * from './projection-materialization.js';
export * from './agent-events-presentation.js';
export * from './tool-presentation.js';
export * from './paths.js';
export * from './control-limits.js';
export * from './requests.js';
export * from './frames.js';
export * from './version.js';
export * from './codec.js';
export * from './seq.js';
export * from './summon.js';
export * from './security.js';
export * from './local-page.js';
export * from './file-match.js';
export {
  SUMMON_SESSION_HELD_CODE,
  sessionHolderNotice,
  summonSessionHeldNotice,
  type SessionHolderNotice,
  type SessionHolderStanding,
} from './session-holder-notice.js';
