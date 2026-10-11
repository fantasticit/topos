/** 整壳预览里「插件」页那张开关表（扁平夹具与它的 `plugin.list` 线上形状）。 */
import { type CapabilityRow } from '@/platform/host/contracts/capability-listings.js';

/*
 * 喂给插件页的那张表。**四种状态各来一行**，因为这一页要验的正是它们长得分不分得开：
 * 普通可拨的、被地基带着关的（`blockedBy`）、钉死的（`pinned`）、开着但还差配置的
 * （`needsConfig` + `models`）。全给成"已启用、可停用"那一种，卡片上那一排就永远
 * 只演得出一个形态。
 */
const CAPABILITIES: readonly CapabilityRow[] = [
  {
    id: 'fixture-foundation',
    packageName: '@fixture/plugin-foundation',
    enabled: true,
    selfEnabled: true,
  },
  {
    id: 'fixture-delegate',
    packageName: '@fixture/plugin-delegate',
    enabled: true,
    selfEnabled: true,
  },
  { id: 'fixture-roster', packageName: '@fixture/plugin-roster', enabled: true, selfEnabled: true },
  {
    id: 'fixture-planner',
    packageName: '@fixture/plugin-planner',
    title: '任务规划',
    description: '为当前任务提供结构化规划能力。',
    enabled: true,
    selfEnabled: true,
  },
  {
    id: 'fixture-pinned',
    packageName: '@fixture/plugin-pinned',
    enabled: true,
    selfEnabled: true,
    pinned: '桌面客户端的核心能力之一：停用后，模型将无法记住此前对话中确认过的事实。',
  },
  { id: 'fixture-budget', packageName: '@fixture/budget', enabled: true, selfEnabled: true },
  { id: 'fixture-files', packageName: '@fixture/files', enabled: true, selfEnabled: true },
  { id: 'fixture', packageName: '@fixture/catalog', enabled: true, selfEnabled: true },
  {
    id: 'extension-reader',
    packageName: '@fixture/extension-reader',
    enabled: true,
    selfEnabled: true,
  },
  {
    id: 'document-reader',
    packageName: '@acme/plugin-document-reader',
    enabled: true,
    selfEnabled: true,
    needsConfig: '尚未指定文档读取模型，因此扩展工具暂不可用。',
    models: [
      {
        key: 'acme.document-reader',
        label: '文档读取模型',
        hint: '需要支持文档所需的输入模态',
        requirements: { anyOf: [{ purpose: 'chat', inputModalities: ['image'] }] },
        profileId: null,
      },
    ],
  },
  {
    id: 'fixture-theme-provider',
    packageName: '@fixture/theme-provider',
    enabled: false,
    selfEnabled: true,
    blockedBy: 'fixture-files',
  },
];

/**
 * 上面那张表的线上形状：`plugin.list` 行 + 启用栏（`blockedBy` 在线上是插件 id）。
 *
 * **插件页此前在这一页上是一张空表。** 不答开关表的后果不是"少一块数据"，而是整屏只剩一个
 * 标题与一行说明——那一页的所有取舍（卡片的底、网格的疏密、开关那一排）在验收台上一个都
 * 看不见。这几行没有版本与摘要，插件目录那张表会挑掉它们，只进开关表。
 */
export const CAPABILITY_WIRE = CAPABILITIES.map(
  ({ id, packageName, title, description, icon, blockedBy, ...enablement }) => ({
    id: packageName,
    capability: { key: id, title, description, icon },
    enablement: {
      ...enablement,
      ...(blockedBy === undefined
        ? {}
        : {
            blockedBy: CAPABILITIES.find((row) => row.id === blockedBy)?.packageName ?? blockedBy,
          }),
    },
  }),
);
