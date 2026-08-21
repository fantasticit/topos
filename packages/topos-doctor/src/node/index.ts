/**
 * `@topos/doctor/node`：**真探测**。
 *
 * 发请求、调 `confine`、列技能目录——三项都真的去问，不靠推断。这一半只有
 * `cli` / `host` 引得动：webview 里没有 `spawn`、没有文件系统，探测不了任何东西。
 *
 * 类型与判断在裸包名那一半（`@topos/doctor`）。
 */
export { probeEndpoint, type EndpointProbe, type EndpointProbeInput } from './endpoint.js';
export { probeSandbox, type SandboxProbeInput } from './sandbox.js';
export { probeSkills, type SkillLister, type SkillProbeInput } from './skills.js';
export { probeDoctor, type DoctorProbeInput } from './collect.js';
