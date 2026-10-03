export interface PluginSlotConsumerValue {
  readonly pluginId: string;
  readonly value: unknown;
}

/** 插件读取声明式扩展槽的只读平台资源。 */
export interface PluginExtensionSlotAccess {
  consumers(id: string): readonly PluginSlotConsumerValue[];
}
