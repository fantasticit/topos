import { Box, Server, Cloud, Plug } from 'lucide-react';
const GLYPHS = { box: Box, server: Server, cloud: Cloud, plug: Plug };
export function ProviderGlyph({ icon, size }: { icon?: string | undefined; size: number }) {
  const Glyph = GLYPHS[icon as keyof typeof GLYPHS] ?? Plug;
  return <Glyph size={size} strokeWidth={1.5} aria-hidden="true" />;
}
