/**
 * 把事实说成人话。零 Node 依赖，命令行与桌面共用。
 *
 * 交出来的是**一组行**而不是一整段文本：调用方各有各的头（命令行要打版本与
 * 平台，界面要摆成卡片），而"沙箱那一格重画一下"不该逼任何人回头去解析文案。
 */
import { sandboxBelowRequirement } from './facts.js';
import type {
  DoctorFacts,
  DoctorVerdict,
  EndpointFacts,
  SandboxFacts,
  SettingSource,
  SettingSources,
} from './facts.js';

/**
 * 出处的中文说法。**按 `SettingSource` 逐个点名**，不留兜底分支——
 * union 里新增一档时编译当场红，而一个 `?? source` 的兜底会让它悄悄漏出英文标识。
 */
const SOURCE_LABELS: Readonly<Record<SettingSource, string>> = {
  env: '环境变量',
  file: '配置文件',
  default: '内置默认',
};

/** 把配置来源码转换为两个消费者共用的用户措辞。 */
export function settingSourceLabel(source: SettingSource): string {
  return SOURCE_LABELS[source];
}

/**
 * 整体结论的中文说法。**与 `SOURCE_LABELS` 同一条规矩**：全量 `Record`，不留兜底分支
 * ——union 里新增一档时编译当场红，而一个 `?? verdict` 的兜底会让英文码悄悄漏到界面上。
 *
 * 这一档尤其漏不得：`doctorVerdict` 的返回值是**唯一被直接摆给用户看**的那个码，
 * 没有登记表时标题上出现的是「环境自检 · sandbox-unavailable」——半句中文半句实现细节。
 */
export const VERDICT_LABELS: Readonly<Record<DoctorVerdict, string>> = {
  ok: '一切正常',
  'sandbox-unavailable': '无可用的沙箱后端',
  'endpoint-unconfigured': '端点未配置完整',
  'endpoint-unreachable': '端点不可达',
};

/**
 * 出处那一行。**逐项列，不合并成一句**：三项来自不同层是常态
 * （文件里配好端点、临时用环境变量换个模型），合并成"部分来自…"就没法排障了。
 */
function sourceLine(sources: SettingSources): string {
  const parts = [
    `地址 ${settingSourceLabel(sources.baseUrl)}`,
    `密钥 ${settingSourceLabel(sources.apiKey)}`,
    `模型 ${settingSourceLabel(sources.model)}`,
  ];
  return `  出处：${parts.join('，')}`;
}

function endpointLine(facts: EndpointFacts): string {
  if (!facts.configured) {
    return `端点：未配置（${facts.missing.join('、')}）`;
  }
  return facts.reachable === true
    ? `端点：可达（${facts.detail}）`
    : `端点：不可达（${facts.detail}）`;
}

/** 完整性那一行**必须写出实际拿到的档位**，且低于要求时明说。 */
function sandboxLines(facts: SandboxFacts): readonly string[] {
  if (!facts.available) {
    return ['沙箱：无可用后端', `  ${facts.detail}`];
  }
  return [
    `沙箱：${facts.backend ?? '（未知后端）'}，强制完整性 ${facts.enforcement ?? '（未知）'}` +
      `（部署要求 ${facts.required}）${sandboxBelowRequirement(facts) ? ' —— 低于要求' : ''}`,
    `  ${facts.detail}`,
  ];
}

function diagnosticLine(facts: DoctorFacts['diagnostics'][number]): string {
  return facts.status === 'failed'
    ? `${facts.title}：探测失败 —— ${facts.detail}`
    : `${facts.title}：${facts.detail}${facts.status === 'warning' ? ' —— 需要关注' : ''}`;
}

/**
 * 报告正文。平台四行固定，随后每个插件诊断各占一行；沙箱在两个分支上都是两行。
 * 调用方不得按固定总行数解释插件诊断。
 */
export function doctorReportLines(facts: DoctorFacts): readonly string[] {
  return [
    endpointLine(facts.endpoint),
    sourceLine(facts.endpoint.sources),
    ...sandboxLines(facts.sandbox),
    ...facts.diagnostics.map(diagnosticLine),
  ];
}
