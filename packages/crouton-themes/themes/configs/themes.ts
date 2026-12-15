// The theme list as plain data — no Vue/Nuxt imports, so server code can import it (#5055).

export type ThemeName = 'ko' | 'minimal' | 'kr11' | 'blackandwhite' | 'brutalist' | 'mtv' | 'terminal' | 'braun' | 'gameboy' | 'riso' | 'eink' | 'blueprint' | 'editorial' | 'default'

type BaseVariant = 'solid' | 'outline' | 'soft' | 'ghost' | 'link'

export interface ThemeConfig {
  name: ThemeName
  label: string
  description?: string
  /** Color swatches to preview the theme's vibe */
  colors: string[]
  /** Default base variant for this theme (solid, outline, ghost, etc.) */
  defaultVariant: BaseVariant
  /**
   * The color scheme this theme was DESIGNED in — its default. Applying the
   * theme sets the color mode to it only while the user has no explicit
   * preference (#1395 relaxed the #1387 pin: every theme now ships a designed
   * counterpart palette for the other scheme, so an explicit light/dark
   * choice always wins). Omit for themes that adapt to both (blackandwhite).
   */
  colorMode?: 'light' | 'dark'
}

export const AVAILABLE_THEMES: ThemeConfig[] = [
  {
    name: 'default',
    label: 'Default',
    description: 'Nuxt UI default styling',
    colors: ['#10b981', '#6b7280', '#f3f4f6'], // emerald, gray, light gray
    defaultVariant: 'solid'
  },
  {
    name: 'ko',
    label: 'KO',
    description: 'Hardware-inspired (Teenage Engineering)',
    colors: ['#f97316', '#1c1917', '#faf5f0'], // orange, dark, cream
    defaultVariant: 'solid', // KO uses solid tactile buttons
    colorMode: 'light'
  },
  {
    name: 'minimal',
    label: 'Minimal',
    description: 'Clean, Bauhaus-inspired',
    colors: ['#000000', '#ffffff', '#e5e5e5'], // black, white, light gray
    defaultVariant: 'outline', // Minimal uses clean outlined style
    colorMode: 'light'
  },
  {
    name: 'kr11',
    label: 'KR-11',
    description: 'Friendly drum machine aesthetic',
    colors: ['#b8e9d2', '#e9d227', '#f7d3ca'], // play-mint, FILL-yellow, pad-1 salmon (#1347)
    defaultVariant: 'soft', // KR-11 uses soft tactile pads
    colorMode: 'light'
  },
  {
    name: 'blackandwhite',
    label: 'Black & White',
    description: 'Compact monochrome dashboard theme',
    colors: ['#000000', '#525252', '#ffffff'], // black, neutral, white
    defaultVariant: 'outline' // Black & White favors outline/subtle surfaces
  },
  {
    name: 'brutalist',
    label: 'Brutalist',
    description: 'Thick borders, hard shadows, zero subtlety',
    colors: ['#0a0a0a', '#ffd800', '#fdfbf5'], // ink, shock yellow, paper
    defaultVariant: 'solid',
    colorMode: 'light'
  },
  {
    name: 'mtv',
    label: 'MTV',
    description: 'Day-glo blocks, clashing neon shadows, Memphis energy',
    colors: ['#ff2d95', '#00e5ff', '#ffe600'], // pink, cyan, yellow
    defaultVariant: 'solid',
    colorMode: 'light'
  },
  {
    name: 'terminal',
    label: 'Terminal',
    description: 'Green phosphor on black, scanlines, inverse video',
    colors: ['#33ff66', '#0a0f0a', '#ffb000'], // phosphor, tube, amber
    defaultVariant: 'solid',
    colorMode: 'dark'
  },
  {
    name: 'braun',
    label: 'Braun',
    description: 'Warm analog hi-fi — cream, hairlines, one orange accent',
    colors: ['#f2efe9', '#f26c1d', '#2e2c29'], // cream, orange, charcoal
    defaultVariant: 'solid',
    colorMode: 'light'
  },
  {
    name: 'gameboy',
    label: 'Game Boy',
    description: 'Four shades of olive green, chunky pixels',
    colors: ['#0f380f', '#8bac0f', '#9bbc0e'], // ink, light, screen
    defaultVariant: 'solid',
    colorMode: 'light'
  },
  {
    name: 'riso',
    label: 'Riso',
    description: 'Two-color riso print — fluoro pink + teal, misregistered',
    colors: ['#ff48b0', '#00887a', '#f7f3e8'], // pink, teal, paper
    defaultVariant: 'solid',
    colorMode: 'light'
  },
  {
    name: 'eink',
    label: 'E-ink',
    description: 'Greyscale reading mode — zero motion, newspaper type',
    colors: ['#1c1c1c', '#6b6b6b', '#f4f2ee'], // ink, gray, paper
    defaultVariant: 'outline',
    colorMode: 'light'
  },
  {
    name: 'blueprint',
    label: 'Blueprint',
    description: 'Cyanotype drafting sheet — white line-work on blue',
    colors: ['#123a63', '#dce9f5', '#ffd66b'], // blue, line, pencil
    defaultVariant: 'solid',
    colorMode: 'dark'
  },
  {
    name: 'editorial',
    label: 'Editorial',
    description: 'Book-style serif on white, sans controls, grey pill buttons',
    colors: ['#F3F3F2', '#282828', '#FFFFFF'], // soft grey, ink, paper (#4520)
    defaultVariant: 'solid',
    colorMode: 'light' // light-only by design
  }
]
