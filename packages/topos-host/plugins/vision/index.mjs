#!/usr/bin/env node
/**
 * Topos 插件示例：把图片交给视觉模型。
 *
 * **这份文件就是插件的全部**（外加同目录的 package.json 那份清单）。想写自己的插件，
 * 照着这两个文件抄，改三件事：清单里的 `tools`、下面 `TOOLS` 里对应的实现、
 * 以及清单里的 `capabilities`（声明什么才做得了什么）。
 *
 * ## 协议（三句话）
 *
 *  1. 宿主起 `node index.mjs --topos-tool <工具名>`，入参 JSON 放在 `TOPOS_TOOL_INPUT`
 *     环境变量里（**不放 argv**：argv 在 `ps` 里看得见）。
 *  2. 你往 stdout 写**一行** `{"ok":true,"output":"…"}`；失败写 `{"ok":false,"error":"…"}`。
 *  3. 其余往 stdout 写的东西一律当日志放过——调试时尽管 `console.log`。
 *
 * 一次调用一个进程：跑完就退，宿主不指望你常驻。
 *
 * ## 这个插件要的东西
 *
 * 端点与密钥由**宿主**在启动时逐条放进环境（用户在设置里指定哪个模型档案负责看图）。
 * 插件自己不去读用户的配置文件——那等于把"读模型凭据"这件事变成插件的能力。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const TOOL_FLAG = '--topos-tool';
const INPUT_ENV = 'TOPOS_TOOL_INPUT';

/** 按文件头认格式。扩展名会骗人：用户传上来的 `.txt` 里装着 PNG 是常态。 */
const SIGNATURES = [
  { mediaType: 'image/png', at: 0, bytes: [0x89, 0x50, 0x4e, 0x47] },
  { mediaType: 'image/jpeg', at: 0, bytes: [0xff, 0xd8, 0xff] },
  { mediaType: 'image/gif', at: 0, bytes: [0x47, 0x49, 0x46, 0x38] },
  { mediaType: 'image/bmp', at: 0, bytes: [0x42, 0x4d] },
  { mediaType: 'image/webp', at: 8, bytes: [0x57, 0x45, 0x42, 0x50] },
];

/** 发出去的图最大多少字节。端点对请求体有上限，而 base64 还要再涨三分之一。 */
const MAX_BYTES = 8 * 1024 * 1024;

const DEFAULT_PROMPT = '描述这张图片的内容。如果里面有文字，把文字原样列出来。';

function mediaTypeOf(bytes) {
  return SIGNATURES.find((one) => one.bytes.every((b, i) => bytes[one.at + i] === b))?.mediaType;
}

const TOOLS = {
  async image_describe(input) {
    const target = String(input.path ?? '');
    if (target === '') {
      return { ok: false, error: 'path 必须是非空字符串。' };
    }
    /*
     * 宿主起进程时把 cwd 设在工作区根，且这个插件只声明了 `workspace-read`。
     * 越界的路径在这里就挡掉——不指望"反正沙箱会拦"：那是第二道，不是第一道。
     */
    const root = process.cwd();
    const resolved = path.resolve(root, target);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
      return { ok: false, error: `路径 ${target} 落在工作区之外。` };
    }

    const endpoint = process.env.TOPOS_VISION_BASE_URL ?? '';
    const model = process.env.TOPOS_VISION_MODEL ?? '';
    const apiKey = process.env.TOPOS_VISION_API_KEY ?? '';
    if (endpoint === '' || model === '') {
      return {
        ok: false,
        error: '还没有指定视觉模型：去设置 → 模型里，给某个档案点「设为视觉」。',
      };
    }

    let bytes;
    try {
      bytes = new Uint8Array(await readFile(resolved));
    } catch (error) {
      return { ok: false, error: `读不了 ${target}：${String(error)}` };
    }
    const mediaType = mediaTypeOf(bytes);
    if (mediaType === undefined) {
      return {
        ok: false,
        error: `${target} 不是能识别的图片格式（认得 PNG / JPEG / GIF / BMP / WebP）。`,
      };
    }
    if (bytes.byteLength > MAX_BYTES) {
      // 端点会拒，而那次拒绝要花几十秒才回来，结论与这里一模一样。
      return {
        ok: false,
        error: `这张图 ${bytes.byteLength} 字节，超过上限 ${MAX_BYTES}，没有发出去。`,
      };
    }

    const response = await fetch(`${endpoint}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: String(input.question ?? DEFAULT_PROMPT) },
              {
                type: 'image_url',
                image_url: {
                  url: `data:${mediaType};base64,${Buffer.from(bytes).toString('base64')}`,
                },
              },
            ],
          },
        ],
      }),
    });
    const text = await response.text();
    if (!response.ok) {
      // 状态码要带出去：模型据它分得清"没这个模型"与"密钥不对"。
      return { ok: false, error: `视觉端点返回 ${response.status}：${text.slice(0, 200)}` };
    }
    let content;
    try {
      content = JSON.parse(text)?.choices?.[0]?.message?.content;
    } catch {
      content = undefined;
    }
    if (typeof content !== 'string' || content === '') {
      // 回空串会让模型以为"这张图里没东西"——那是个假答案，比报错糟得多。
      return { ok: false, error: `视觉端点没有回正文：${text.slice(0, 200)}` };
    }
    return { ok: true, output: content };
  },
};

async function main() {
  const argv = process.argv.slice(2);
  const name = argv[argv.indexOf(TOOL_FLAG) + 1];
  const tool = TOOLS[name];
  if (argv.indexOf(TOOL_FLAG) === -1 || tool === undefined) {
    return { ok: false, error: `不认识的工具：${String(name)}` };
  }
  let input = {};
  try {
    input = JSON.parse(process.env[INPUT_ENV] ?? '{}');
  } catch {
    return { ok: false, error: `${INPUT_ENV} 不是合法 JSON。` };
  }
  return tool(input);
}

main()
  .then((reply) => {
    process.stdout.write(`${JSON.stringify(reply)}\n`);
  })
  .catch((error) => {
    // 插件自己炸了也要给一行结果：不给的话宿主只能报"没吐出结果行"，而真正的原因在这里。
    process.stdout.write(`${JSON.stringify({ ok: false, error: String(error) })}\n`);
  });
