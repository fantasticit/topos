import type { ToolResult, Tool } from '@topos/core';
import { parseGenUiDocument } from './schema.js';

export const GENUI_TOOL_NAME = 'genui_render';

/** 由运行时持久化完整结果；工具本身不提交用户动作，也不调用模型。 */
export function createGenUiTool(): Tool & { execute(input: unknown): Promise<ToolResult> } {
  return {
    name: GENUI_TOOL_NAME,
    description:
      '创建可交互界面，桌面端在工具结果与会话侧栏显示，其他宿主保留 JSON。' +
      '参数 document 为 {version?:1,title?:string,items:[组件]}。组件按 type 区分：' +
      'text(content,size?),row/col/grid/card(items,title?,cols?),badge(label),stat(label,value),progress(label,value),' +
      'divider,table(columns:string[],rows:二维标量数组),chart(kind:bars|line|donut,data:[{label,value}]),' +
      'input/textarea(id,label,value?),select(id,label,options:string[],value?),checkbox/switch(id,label,checked?),' +
      'slider(id,label,min,max,step?,value?),button(label,action?),quiz(question,options:[{label,correct,feedback?}],explanation?),' +
      'tabs(tabs:[{label,items}]),accordion(title,items),code(code,lang?)。' +
      '按钮 action 是发给模型的明确请求；字段值仅在用户提交时一起发送。本地排序、选择、测验不调用模型。' +
      '不支持 HTML、脚本、远程资源、密码或密钥输入；最多 200 节点、8 层、65536 字符。' +
      '只使用列出的字段；不要声称界面已经替用户执行了任何动作。',
    inputSchema: {
      type: 'object',
      properties: { document: { type: 'object', description: '完整的声明式界面文档。' } },
      required: ['document'],
    },
    async execute(input: unknown): Promise<ToolResult> {
      try {
        const raw = input as { document?: unknown } | null;
        const document = parseGenUiDocument(raw?.document);
        return { ok: true, output: JSON.stringify(document) };
      } catch (error: unknown) {
        return {
          ok: false,
          code: 'invalid-input',
          output: `界面描述无效：${error instanceof Error ? error.message : '请检查文档格式。'}`,
        };
      }
    },
  };
}
