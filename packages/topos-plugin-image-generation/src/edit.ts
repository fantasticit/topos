import { resolveWithinWorkspace, type Tool, type ToolContext, type ToolResult } from '@topos/core';
import { stringField, toolFailure } from '@topos/core/extension';
import { guardWriteMode, guardWritePath } from '@topos/core/tool-guard';
import { createGenerateTool, type GenerateOutlets } from './generate.js';
import { mediaTypeOf, retargetExtension } from './media.js';
import { IMAGE_EDIT_TOOL, type ImageEditInput } from './edit-adapter.js';
import type { ImageBytes } from './types.js';

/** 沿现有落盘与产物出口交付；源图只来自当前工作区，绝不覆盖源图。 */
export function createEditTool(
  edit: (input: ImageEditInput) => Promise<ImageBytes>,
  outlets: GenerateOutlets = {},
): Tool {
  const operations = new Set<string>();
  return {
    name: IMAGE_EDIT_TOOL,
    uiPresentation: { title: '编辑图片', tone: 'violet', icon: 'image' },
    description:
      '根据修改要求编辑工作区内的参考图片，将新结果保存到另一路径。参考图会发送给已指派的编辑模型。',
    inputSchema: {
      type: 'object',
      properties: {
        operationId: { type: 'string', description: '独立操作标识；重试同一操作保持不变。' },
        prompt: { type: 'string', description: '需要修改与保留的内容。' },
        referencePath: { type: 'string', description: '已授权使用的工作区参考图片路径。' },
        path: { type: 'string', description: '新图片路径，不得覆盖源图。' },
        size: { type: 'string', description: '提供方支持的尺寸，可省略。' },
      },
      required: ['prompt', 'referencePath', 'path', 'operationId'],
    },
    async execute(input, context) {
      const id = stringField(input, 'operationId');
      if (!id || !/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
        return toolFailure('invalid-input', '请提供独立的编辑操作标识。');
      }
      if (operations.has(id)) {
        return toolFailure(
          'command-failed',
          '本次运行已处理此编辑操作。请检查结果文件，不要重复发起请求。',
        );
      }
      if (operations.size >= 100) {
        return toolFailure(
          'command-failed',
          '本次运行的编辑操作已达到上限。请检查已有结果后新建任务。',
        );
      }
      operations.add(id);
      try {
        return await executeEdit(edit, outlets, input, context);
      } catch {
        return toolFailure(
          'command-failed',
          '无法读取参考图或图片编辑已中断。请检查当前操作及工作区文件后重试。',
        );
      }
    },
  };
}
async function executeEdit(
  edit: (input: ImageEditInput) => Promise<ImageBytes>,
  outlets: GenerateOutlets,
  input: unknown,
  context: ToolContext,
): Promise<ToolResult> {
  const source = stringField(input, 'referencePath');
  const prompt = stringField(input, 'prompt');
  if (!source || !prompt || prompt.length > 16_384) {
    return toolFailure('invalid-input', '请选择参考图并填写有效的修改要求。');
  }
  const denied = guardWriteMode(context.policy, IMAGE_EDIT_TOOL);
  if (denied !== undefined) {
    return denied;
  }
  const sourcePath = resolveWithinWorkspace(context.policy.workspaceRoot, source, context.resolver);
  const destination = guardWritePath(context, stringField(input, 'path') ?? '');
  if (destination.kind === 'rejected') {
    return destination.result;
  }
  if (destination.path === sourcePath) {
    return toolFailure('invalid-input', '编辑结果必须保存到新的路径。');
  }
  const signals = [context.signal, outlets.signal].filter(
    (one): one is AbortSignal => one !== undefined,
  );
  const signal = signals.length === 0 ? undefined : AbortSignal.any(signals);
  signal?.throwIfAborted();
  const referenceBytes = await context.fs.readBytes(sourcePath);
  const referenceType = mediaTypeOf(referenceBytes);
  if (!referenceType || referenceBytes.byteLength > 16_777_216) {
    return toolFailure('invalid-input', '参考文件不是支持的图片，或超过大小上限。请重新选择图片。');
  }
  const execute = () =>
    createGenerateTool(
      async (request) => {
        signal?.throwIfAborted();
        const image = await edit({
          ...request,
          reference: { bytes: referenceBytes, mediaType: referenceType },
          signal,
        });
        signal?.throwIfAborted();
        const final = guardWritePath(
          context,
          retargetExtension(stringField(input, 'path') ?? '', image.mediaType),
        );
        if (final.kind === 'rejected' || final.path === sourcePath) {
          throw new Error('IMAGE_EDIT_SOURCE_OVERWRITE');
        }
        return image;
      },
      { ...outlets, signal },
    ).execute(input, context);
  return execute();
}
