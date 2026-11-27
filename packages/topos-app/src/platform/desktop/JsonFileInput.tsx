import {
  JsonFileInput as SharedJsonFileInput,
  JsonFileReaderProvider,
} from '@/shared/ui/JsonFileInput.js';
import { chooseJsonFile, fileDialogInvoke } from './desktop-system.js';
import type { ComponentProps } from 'react';
const read = () => chooseJsonFile(window);
/** 兼容原生入口；应用组合层与共享控件使用同一读端口。 */
export function JsonFileInput(props: ComponentProps<typeof SharedJsonFileInput>) {
  return (
    <JsonFileReaderProvider read={fileDialogInvoke(window) ? read : undefined}>
      <SharedJsonFileInput {...props} />
    </JsonFileReaderProvider>
  );
}
