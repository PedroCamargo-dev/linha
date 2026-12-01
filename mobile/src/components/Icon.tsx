// Ícone único do app: `lucide-react` com 18px, traço 1.75, `currentColor`.
// O SVG é decorativo (o rótulo acessível fica no botão). `size` sobe para 20
// só no botão de voltar, conforme o sistema visual.

import type { LucideIcon, LucideProps } from 'lucide-react'

export interface IconProps extends Omit<LucideProps, 'size' | 'strokeWidth'> {
  icon: LucideIcon
  size?: number
}

export default function Icon({ icon: Glyph, size = 18, ...props }: IconProps) {
  return (
    <Glyph
      size={size}
      strokeWidth={1.75}
      aria-hidden="true"
      focusable="false"
      {...props}
    />
  )
}
