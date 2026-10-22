type PreviewClient = { report: (summary: { height: number }) => Promise<void> };

export function mountPluginSurface(element: HTMLElement, client: PreviewClient) {
  const pane = document.createElement('div');
  pane.style.cssText =
    'display:grid;grid-template-columns:minmax(0,1fr) 360px;height:100%;min-height:0;overflow:hidden';
  for (const side of ['left', 'right']) {
    const column = document.createElement('section');
    column.dataset.scrollColumn = side;
    column.style.cssText = 'min-height:0;overflow:auto;overscroll-behavior:contain';
    const content = document.createElement('div');
    content.style.height = '1600px';
    column.append(content);
    pane.append(column);
  }
  element.append(pane);
  void client.report({ height: 760 });
  return () => pane.remove();
}
