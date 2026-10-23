'use strict';

/**
 * 占位内容统一检测（唯一事实源）。
 *
 * 被两处共用，避免正则各写一份而漂移：
 *  - ESLint 规则 `topos/no-placeholder-domain`（扫字符串字面量 / 模板 / JSX 文本 / 注释）
 *  - 提交前 / CI 脚本 `tools/check-no-placeholder.mjs`（按行扫源文件文本）
 *
 * 规范见 control/rules/coding-standards.md §1.8。只拦「看起来像真实、其实是占位」的三类：
 *  1. example.com / .org / .net 占位域名（含子域，如 wa.example.com）。
 *  2. `@<可解析域名>`（com/org/net 结尾）形态的占位邮箱。
 *  3. 非环回的具体 IPv4:端口（127.0.0.1 / localhost 是唯一豁免）。
 *
 * 刻意放行（避免误伤本项目大量真实写法）：
 *  - OOXML / W3C 命名空间 URL（如 schemas.openxmlformats.org、purl.org）——无 `@` 且非 example。
 *  - 真实第三方服务域名（无 `@` 且非 example）、scoped 包名（@topos/core）、版本号（eslint@8.57.1）。
 *  - 本机 127.0.0.1[:port] / localhost、占位邮箱 ***@***。
 */

// 域名 / 邮箱：全局匹配，scanText 内会重置 lastIndex 后复用。
const PLACEHOLDER_RES = [
  { re: /\bexample\.(?:com|org|net)\b/gi, hint: '占位域名 example.com/org/net' },
  { re: /@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|org|net)\b/gi, hint: '占位邮箱（@ 后为可解析域名）' },
];

// 非环回 IPv4:端口。左侧 lookbehind 排除「更长数字串的一部分」（如版本号 1.2.3.4.5）。
const IP_PORT_RE = /(?<![\w.])(\d{1,3}(?:\.\d{1,3}){3}):\d+/g;
const ALLOWED_IPS = new Set(['127.0.0.1']);

const FIX_HINT =
  '请改用占位形式：本机用 127.0.0.1 / localhost；非本机域名 / 端点用字面量 ip:port（可带协议 / 路径，如 http://ip:port/api）；邮箱用 ***@***。详见 control/rules/coding-standards.md §1.8。';

/**
 * 扫描一段文本（一行、一个字符串字面量或一段注释），返回所有命中。
 * @param {string} text
 * @returns {{ index: number, match: string, hint: string }[]}
 */
function scanText(text) {
  const hits = [];
  for (const { re, hint } of PLACEHOLDER_RES) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      hits.push({ index: m.index, match: m[0], hint });
      if (m.index === re.lastIndex) {
        re.lastIndex++; // 理论不触发；防御零宽匹配死循环
      }
    }
  }
  IP_PORT_RE.lastIndex = 0;
  let ip;
  while ((ip = IP_PORT_RE.exec(text)) !== null) {
    if (!ALLOWED_IPS.has(ip[1])) {
      hits.push({ index: ip.index, match: ip[0], hint: '非环回具体 IP:端口' });
    }
  }
  return hits;
}

module.exports = { PLACEHOLDER_RES, IP_PORT_RE, ALLOWED_IPS, FIX_HINT, scanText };
