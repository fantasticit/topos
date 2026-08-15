/**
 * 评测的环境契约：端点从哪儿读、怎么断言两条引擎打的是同一个端点。
 *
 * **凭证只经内存传递。** 它不进结果文件、不进报告、不进任何日志行——本模块转出的
 * 每一个函数要么返回配置对象本身（留在进程里），要么返回一段已经把凭证摘掉的描述。
 *
 * 为什么要读 `.env` 文件而不是只认 `process.env`：本仓库的端点凭证本来就落在
 * 若干个 `.env` 里，让评测脚本自己去拼一遍环境变量，等于要求跑分的人先把凭证
 * 复制到命令行历史里。**读文件是更少的一次外泄机会，不是便利。**
 */
import fs from 'node:fs';

/** 一行 `KEY=VALUE`。不做 shell 展开、不认多行值——够用，且不会把引号规则搞错。 */
function parseDotenv(text) {
  const table = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) {
      continue;
    }
    const eq = line.indexOf('=');
    if (eq <= 0) {
      continue;
    }
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    table[key] = value;
  }
  return table;
}

/**
 * 按顺序合并若干 `.env` 文件与 `process.env`。
 *
 * **`process.env` 优先级最高**：跑分的人临时用环境变量覆盖某一项，不该被文件里的
 * 旧值悄悄压回去。文件不存在按空表处理——不是每台机器都配齐了所有文件。
 */
export function loadEnvFiles(paths) {
  const merged = {};
  for (const file of paths) {
    if (!fs.existsSync(file)) {
      continue;
    }
    Object.assign(merged, parseDotenv(fs.readFileSync(file, 'utf8')));
  }
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && value !== '') {
      merged[key] = value;
    }
  }
  return merged;
}

/** 缺项一律点名。「少了点什么」这种话对排错毫无价值。 */
function require3(env, keys, label) {
  const missing = keys.filter((key) => (env[key] ?? '').trim() === '');
  if (missing.length > 0) {
    throw new Error(`${label} 缺少环境变量：${missing.join('、')}`);
  }
}

/**
 * 解析两条引擎各自的端点。
 *
 * 两者打的是**同一个主机、同一个模型**，但方言不同：Topos 说 OpenAI 方言（`/v1`），
 * Claude Agent SDK 只会说 Anthropic 方言（`/anthropic`）。方言差异是**结构性的**，
 * 不是配置疏忽——一致性断言因此落在「主机 + 模型」上，方言各自声明（见 `assertSameEndpoint`）。
 */
export function resolveEndpoints(env) {
  require3(env, ['OPENAI_BASE_URL', 'OPENAI_API_KEY', 'AI_MODEL'], 'Topos 端点');
  const topos = {
    dialect: 'openai',
    baseUrl: env.OPENAI_BASE_URL,
    apiKey: env.OPENAI_API_KEY,
    model: env.AI_MODEL,
  };
  const anthropicBase = env.ANTHROPIC_BASE_URL;
  const anthropicKey = env.ANTHROPIC_API_KEY;
  const anthropicModel = env.AI_DECK_MODEL ?? env.AI_MODEL;
  const claude =
    (anthropicBase ?? '') === '' || (anthropicKey ?? '') === ''
      ? undefined
      : {
          dialect: 'anthropic',
          baseUrl: anthropicBase,
          apiKey: anthropicKey,
          model: anthropicModel,
        };
  return { topos, claude };
}

/** 端点的可打印描述：**只有主机与模型**，路径以下一律不出现。 */
export function describeEndpoint(endpoint) {
  return `${new URL(endpoint.baseUrl).host} · ${endpoint.model}`;
}

/**
 * 控制变量的前提断言（spec「控制变量的环境一致性断言」）。
 *
 * 不一致时**不发起任何模型调用**，并且点名是哪两项不一致——「配置不一致」这四个字
 * 说了等于没说，而这条断言存在的全部理由就是让人当场能改对。
 */
export function assertSameEndpoint(arms) {
  const seen = [];
  for (const arm of arms) {
    const host = new URL(arm.endpoint.baseUrl).host;
    seen.push({ name: arm.name, host, model: arm.endpoint.model });
  }
  const first = seen[0];
  for (const other of seen.slice(1)) {
    if (other.host !== first.host) {
      throw new Error(
        `端点主机不一致：${first.name} 打的是 ${first.host}，${other.name} 打的是 ${other.host}。` +
          '控制变量的前提不成立，拒绝运行。',
      );
    }
    if (other.model !== first.model) {
      throw new Error(
        `模型名不一致：${first.name} 用的是 ${first.model}，${other.name} 用的是 ${other.model}。` +
          '控制变量的前提不成立，拒绝运行。',
      );
    }
  }
  return { host: first.host, model: first.model };
}
