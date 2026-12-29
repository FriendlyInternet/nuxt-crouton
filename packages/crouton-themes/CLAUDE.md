# CLAUDE.md - @fyit/crouton-themes

## Package Purpose

Swappable UI themes for Nuxt applications using Nuxt UI 4. Each theme is a self-contained Nuxt layer that provides design tokens, Nuxt UI component variants, and optional custom components. Themes are tree-shakeable via subpath exports.

## Key Files

| File | Purpose |
|------|---------|
| `package.json` | Subpath exports for each theme (`./ko`, `./brutalist`, etc.) |
| `{theme}/nuxt.config.ts` | Layer entry point - imports CSS, registers components |
| `{theme}/app.config.ts` | Nuxt UI theme overrides (variants, compoundVariants) |
| `{theme}/assets/css/main.css` | Design tokens (CSS custom properties), utility classes |
| `{theme}/components/` | Optional theme-specific components |

## Architecture

```
packages/nuxt-crouton-themes/
├── package.json              # Subpath exports
├── themes/                   # Theme switching utilities
│   ├── nuxt.config.ts        # Layer config
│   ├── composables/
│   │   └── useThemeSwitcher.ts # Theme switching composable
│   └── components/
│       └── ThemeSwitcher.vue   # UI component for theme switching
├── ko/                       # KO theme (Teenage Engineering inspired)
│   ├── nuxt.config.ts        # Layer config
│   ├── app.config.ts         # Nuxt UI variants
│   ├── assets/
│   │   ├── css/main.css      # Design tokens, ko-bezel classes
│   │   └── fonts/tt34.otf    # Tech font
│   └── components/           # KoLed, KoKnob, KoPanel, etc.
├── minimal/                  # Minimal theme (black lines, white bg)
│   ├── nuxt.config.ts        # Layer config
│   ├── app.config.ts         # Nuxt UI variants
│   └── assets/css/main.css   # Design tokens, minimal classes
├── kr11/                     # KR-11 theme (Korg rhythm box inspired)
│   ├── nuxt.config.ts        # Layer config
│   ├── app.config.ts         # Nuxt UI variants
│   ├── assets/css/main.css   # Design tokens, kr classes
│   └── components/           # KrDisplay, KrPad, KrLed, etc.
└── brutalist/                # Future theme
```

## Themes Layer (`./themes`)

The theming layer provides theme switching utilities that work across all themes. Includes a composable for managing theme state and a UI component for theme selection.

### useThemeSwitcher Composable

Manages theme state with SSR support and localStorage persistence.

```ts
const {
  currentTheme,        // Readonly ref of current theme name
  currentThemeConfig,  // Current theme config object
  variant,             // Computed variant for Nuxt UI (undefined for 'default')
  themes,              // Array of available theme configs
  setTheme,            // Function to set theme by name
  cycleTheme           // Function to cycle to next theme
} = useThemeSwitcher()
```

**Theme Names:** `'ko' | 'minimal' | 'kr11' | 'blackandwhite' | 'brutalist' | 'mtv' | 'terminal' | 'braun' | 'gameboy' | 'riso' | 'eink' | 'blueprint' | 'editorial' | 'default'`

**Features:**
- SSR-compatible state via `useState`
- Persists to localStorage (`nuxt-crouton-theme`)
- Adds body class (`theme-ko`, `theme-minimal`, etc.) for CSS targeting
- Returns `undefined` variant for 'default' theme (uses Nuxt UI defaults)

### ThemeSwitcher Component

UI component for theme switching with three modes.

```vue
<!-- Dropdown selector (default) -->
<ThemeSwitcher />

<!-- Inline button group -->
<ThemeSwitcher mode="inline" />

<!-- Single button that cycles through themes -->
<ThemeSwitcher mode="cycle" />
```

**Props:**
- `mode`: `'dropdown' | 'inline' | 'cycle'` (default: `'dropdown'`)
- `size`: `'xs' | 'sm' | 'md' | 'lg'` (default: `'sm'`)

### Usage

```ts
// nuxt.config.ts - extend themes layer + specific themes
export default defineNuxtConfig({
  extends: [
    '@fyit/crouton-themes/themes',
    '@fyit/crouton-themes/ko',
    '@fyit/crouton-themes/minimal',
    '@fyit/crouton-themes/kr11'
  ]
})
```

```vue
<script setup>
const { variant } = useThemeSwitcher()
</script>

<template>
  <!-- Theme switcher in header -->
  <ThemeSwitcher />

  <!-- Components use selected theme variant -->
  <UButton :variant="variant" color="primary">Themed Button</UButton>
  <UInput :variant="variant" placeholder="Themed input" />
</template>
```

---

## Available Themes

### Editorial Theme (`./editorial`) — #4520

A quiet, reading-first look: book-style serif body text on plain white, small
sans-serif controls, soft-grey pill buttons, grey links with a faint underline.

- **Prefix:** `editorial-` (marker in `lib/subtractive.ts`; strips colour, shape,
  font family/weight and underlines, keeps spacing/text sizes/transitions + focus ring)
- **Tokens:** `--editorial-*` in `editorial/assets/css/main.css` (paper/soft/ink/
  muted/link/faint, `mark` highlight, seven accents, font stacks, `--editorial-measure`)
- **Fonts:** free OFL stand-ins (Source Serif 4, Inter, JetBrains Mono, Chakra Petch)
  via `@nuxt/fonts` `fonts.families` in `editorial/nuxt.config.ts` — downloaded at
  build time and self-hosted at `/_fonts/`; no committed font files
- **Coverage:** the same 13 components as minimal; badge is a deliberate pass (`solid`)
- **Light-only** by design (`colorMode: 'light'`) — see Dual scheme below
- Opt-in layer (not pulled in by `./themes`); kassa and the playground extend it

### Riso / E-ink / Blueprint Themes (`./riso`, `./eink`, `./blueprint`) — #1311

The wildcard trio (owner's picks):
- **Riso** (`riso-`): two-color risograph — fluoro pink + teal on warm paper,
  misregistration shadows (each "ink layer" slightly off), SVG-turbulence grain,
  wavy-underline links. Tokens `--riso-*`.
- **E-ink** (`eink-`): greyscale reading mode — ZERO motion (states flip like a
  page refresh), underline-only inputs, double-rule newspaper cards with serif
  headers, small-caps badges. Tokens `--eink-*`.
- **Blueprint** (`bp-`): cyanotype drafting sheet — white line-work on deep blue,
  faint 24px grid ambient, double-frame drawn parts, dashed dimension separators,
  a pencil-yellow accent for alerts/callouts. Dark ambient drives `--ui-bg` +
  light text. Tokens `--bp-*`.

All three: named variants `<name>` / `<name>-{solid,outline,soft,ghost,link}`
(button) + `<name>` for input/card/badge/separator; ambient USwitch chrome; zero
`!important` via the shared replacer.

### Game Boy Theme (`./gameboy`)

The original DMG LCD: FOUR shades of olive green (`--gb-0..3`) and nothing else.
Square corners, chunky 3px "pixel" borders, RPG dialog-box cards (double frame),
a `▶` cursor on ghost hover. Error/warning map onto the shades via inversion +
hazard stripes — never hue. Body copy is always gb-0-on-gb-3/gb-2 (the AA pair);
other shade pairs are decorative-only.

**Nuxt UI Variants:** `gameboy` / `gameboy-{solid,outline,soft,ghost,link}` (UButton);
`gameboy` for UInput, UCard, UBadge, USeparator. USwitch themed ambiently.

### Braun Theme (`./braun`)

Warm analog hi-fi (Dieter Rams): cream chassis, 1px hairlines, very soft real
shadows, machined 3px radii, small letterspaced silkscreen labels, and the ONE
signature orange. The calm sibling of KO/KR-11.

**Nuxt UI Variants:** `braun` / `braun-{solid,outline,soft,ghost,link}` (UButton);
`braun` for UInput, UCard, UBadge, USeparator. USwitch = the sliding pill toggle
(ambient). **Custom components:** `<BraunKnob>` (drag dial with orange index),
`<BraunLabel>` (silkscreen label). Tokens: `--braun-{cream,cream-raised,charcoal,hairline,orange,red,text,label,radius,shadow,shadow-pressed,ease}`.

### Terminal Theme (`./terminal`)

Green phosphor on near-black — monospace everything, faint glow, inverse-video
states, subtle scanline overlay. Amber is the alert channel.

**Design Language:** `--term-{bg,bg-raised,phosphor,phosphor-dim,phosphor-soft,amber,glow}`;
primary = inverse video, neutral = framed, error = amber; ghost renders a `> ` prompt;
links use dashed underscores. The ambient rule sets the tube background, readable light
text AND `--ui-bg` (so app shells painting with the Nuxt UI surface token go dark too).

**Nuxt UI Variants:** `terminal` / `terminal-{solid,outline,soft,ghost,link}` (UButton);
`terminal` for UInput, UCard, UBadge, USeparator. USwitch themed ambiently (phosphor LED).
Built on replacers per the #1305 spike verdict — not `unstyled`.

### MTV Theme (`./mtv`)

Early-MTV (1981): day-glo color blocking, hard shadows in a CLASHING neon,
a degree of tilt, stickers everywhere. Text stays ink-on-light — neon is for
fills/shadows/accents only.

**Design Language:**
- Slabs with 2px ink borders and offset shadows in a *different* neon
  (pink slab → cyan shadow, ink → pink, cyan → pink)
- Shock palette: `--mtv-{ink,paper,pink,cyan,yellow,purple}`
- Hover tilts ~1deg (disabled under `prefers-reduced-motion`); stickers pre-tilted
- Card = taped-up promo (cyan header band, hazard-stripe footer); link = highlighter swipe

**Nuxt UI Variants:** `mtv` / `mtv-{solid,outline,soft,ghost,link}` (UButton);
`mtv` for UInput, UCard, UBadge, USeparator. USwitch themed ambiently.

### Brutalist Theme (`./brutalist`)

Thick borders, hard shadows, zero subtlety — the anti-"tasteful SaaS" theme.

**Design Language:**
- 3px black borders, hard offset box-shadows (no blur), square corners
- Off-white paper, near-black ink, shock-yellow accent, alarm-red error
- Uppercase 800-weight labels; states snap (75ms steps) instead of gliding
- Buttons lift on hover (+shadow) and slam flat on press (shadow to 0)

**Nuxt UI Variants:**
- Named variants `brutalist` / `brutalist-{solid,outline,soft,ghost,link}` for UButton;
  `brutalist` for UInput, UCard, UBadge, USeparator
- Color mappings: primary→yellow slab, neutral→ink slab, error→red slab

**Design Tokens:** `--brutalist-{paper,ink,accent,danger,border,shadow,shadow-hover,snap}`

**Coverage note:** interaction chrome only — no custom components; data surfaces
stay calm by design (see the chrome-vs-data rule, #1333).

### Minimal Theme (`./minimal`)

Super clean, minimalist design with black lines on white background.

**Design Language:**
- Black 2px borders, no rounded corners
- Pure white background, black text
- System font stack for modern, clean typography
- No shadows, no gradients - pure geometry
- Subtle hover states with color inversion

**Nuxt UI Variants:**
- `variant="minimal"` for UButton, UInput, UCard, USeparator
- Color mappings: primary→filled black, neutral→gray outline, error→red on hover

**CSS Utilities:**
- `.minimal-border` - 1px black border
- `.minimal-border-thick` - 2px black border
- `.minimal-grid` - Subtle grid pattern background
- `.minimal-hover-lift` - Hover lift animation
- `.minimal-font` / `.minimal-font-mono` - Typography

**Design Tokens:**
- `--minimal-white` / `--minimal-black`
- `--minimal-gray-50` through `--minimal-gray-900`
- `--minimal-border-width` / `--minimal-border-width-thick`
- `--minimal-radius` (0 for sharp corners)
- `--minimal-transition` (150ms ease)

---

### KR-11 Theme (`./kr11`)

Friendly, tactile styling inspired by the Korg KR-11 Compact Rhythm Box.

**Design Language:**
- Light gray chassis with soft shadows
- Cream-colored tactile pads with subtle depth
- Red LED 7-segment display on black background
- Colorful accent buttons (coral, gold, mint)
- Horizontal speaker grill pattern
- Rounded corners (8px pads, 12px cards)

**Nuxt UI Variants:**
- `variant="kr11"` for UButton, UInput, UCard, UBadge
- Color mappings: primary→mint, neutral→cream, warning→gold, error→coral

**Custom Components:**
- `<KrDisplay>` - 7-segment LED tempo display with blink animation
- `<KrPad>` - Tactile drum pad buttons (cream, coral, gold, mint)
- `<KrLed>` - Status LED indicators (yellow, green, with blink)
- `<KrKnob>` - Rotary control with drag interaction
- `<KrSpeakerGrill>` - Horizontal slot speaker pattern

**CSS Utilities:**
- `.kr-surface` / `.kr-surface-light` / `.kr-surface-dark`
- `.kr-display` / `.kr-display-text` - LED display styling
- `.kr-grill` / `.kr-grill-slots` - Speaker grill pattern
- `.kr-led` / `.kr-led--yellow` / `.kr-led--green` - LED indicators
- `.kr-knob` - Rotary knob styling
- `.kr-text-label` - Small uppercase labels
- `.kr-seam` - Panel seam divider

**Design Tokens:**
- Chassis: `--kr-chassis`, `--kr-chassis-light`, `--kr-chassis-dark`
- Display: `--kr-display-bg`, `--kr-display-red`, `--kr-display-red-glow`
- Pads: `--kr-pad-cream`, `--kr-pad-coral`, `--kr-pad-gold`, `--kr-pad-mint`
- LEDs: `--kr-led-yellow`, `--kr-led-green`, `--kr-led-off`

**Usage:**
```ts
// nuxt.config.ts
export default defineNuxtConfig({
  extends: ['@fyit/crouton-themes/kr11']
})
```

```vue
<template>
  <!-- Nuxt UI with KR11 variants -->
  <UButton variant="kr11" color="primary">Play</UButton>
  <UButton variant="kr11" color="warning">Fill 1</UButton>
  <UButton variant="kr11" color="error">1</UButton>

  <!-- Custom KR components (auto-imported as Kr*) -->
  <KrDisplay value="120" :blink="isPlaying" />
  <KrPad color="mint" label="▶" @click="play" />
  <KrLed state="on" color="green" />
  <KrKnob v-model="tempo" :min="40" :max="240" />
  <KrSpeakerGrill :slots="8" />
</template>
```

---

### KO Theme (`./ko`)

Hardware-inspired styling based on the Teenage Engineering KO II sampler.

**Design Language:**
- Tactile button bevels with pseudo-element dark bezels
- LCD-style inputs with orange-on-dark aesthetic
- Hardware panel cards with inset shadows
- Industrial color palette (grays, orange, pink, blue, red)

**Nuxt UI Variants:**
- `variant="ko"` for UButton, UInput, UCard
- Color mappings: primary→orange, neutral→dark, error→red, secondary→pink, info→blue

**Own font:** `ko-tech` (`assets/fonts/tt34.otf`) is listed in `ko/nuxt.config.ts` as `fonts.families: [{ name: 'ko-tech', provider: 'none' }]` — rule: a theme that brings its own font file lists it with `provider: 'none'` so the build never searches font websites for it (#5935).

**Custom Components:**
- `<KoLed>` - LED indicators with glow animations (off, on, blink, fast, alive)
- `<KoKnob>` - Rotary controls with drag interaction
- `<KoPanel>` - Display panels with glass overlay
- `<KoDisplay>` - 7-segment style readouts
- `<KoButton>` - Full tactile buttons with LED slots
- `<KoLabel>` - Hardware-style labels
- `<KoPunchHole>` - Decorative punch holes
- `<KoSpeakerGrill>` - Speaker grill pattern

## Usage

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  extends: ['@fyit/crouton-themes/ko']
})
```

```vue
<template>
  <!-- Nuxt UI with KO variants -->
  <UButton variant="ko" color="primary">Orange</UButton>
  <UInput variant="ko" placeholder="LCD INPUT" />
  <UCard variant="ko">Hardware panel</UCard>

  <!-- Custom KO components (auto-imported as Ko*) -->
  <KoLed state="blink" />
  <KoKnob v-model="value" :min="0" :max="100" />
</template>
```

## Common Tasks

### Add a new theme

1. Create theme directory:
   ```bash
   mkdir -p packages/nuxt-crouton-themes/brutalist/{assets/css,components}
   ```

2. Create `nuxt.config.ts`:
   ```ts
   import { fileURLToPath } from 'node:url'
   import { join } from 'node:path'

   const currentDir = fileURLToPath(new URL('.', import.meta.url))

   export default defineNuxtConfig({
     $meta: {
       name: 'nuxt-crouton-themes/brutalist',
       description: 'Brutalist theme for Nuxt UI'
     },
     css: [join(currentDir, 'assets/css/main.css')],
     components: {
       dirs: [{
         path: join(currentDir, 'components'),
         prefix: 'Brutalist',
         global: true
       }]
     }
   })
   ```

   If the theme ships its own font file, list each family in `fonts.families` with `provider: 'none'` (#5935).

3. Create `app.config.ts` with Nuxt UI overrides:
   ```ts
   export default defineAppConfig({
     ui: {
       colors: { primary: 'zinc', neutral: 'stone' },
       button: {
         variants: { variant: { brutalist: '' } },
         compoundVariants: [
           { variant: 'brutalist', class: 'brutalist-button' }
         ]
       }
     }
   })
   ```

4. Create `assets/css/main.css` with design tokens

5. Update package.json exports:
   ```json
   "exports": {
     "./ko": "./ko/nuxt.config.ts",
     "./brutalist": "./brutalist/nuxt.config.ts"
   }
   ```

### Add a component variant to existing theme

1. Edit `{theme}/app.config.ts`
2. Add to `variants.variant` object to register the variant name
3. Add `compoundVariants` entries for color combinations
4. Create corresponding CSS classes in `assets/css/main.css`

### Add design tokens

1. Edit `{theme}/assets/css/main.css`
2. Add CSS custom properties in `:root` block
3. Use in component styles: `var(--theme-token-name)`

### Add a custom component

1. Create `{theme}/components/ComponentName.vue`
2. Component auto-imports as `{Prefix}ComponentName` (e.g., `KoLed`)

## CSS Class Naming

Each theme should namespace its classes:

| Theme | Prefix | Example |
|-------|--------|---------|
| KO | `ko-` | `ko-bezel`, `ko-tactile`, `ko-input` |
| Minimal | `minimal-` | `minimal-btn`, `minimal-card`, `minimal-border` |
| KR-11 | `kr-` | `kr-pad`, `kr-display`, `kr-led` |
| Brutalist | `brutalist-` | `brutalist-button`, `brutalist-card` |

## Design Token Naming

Use theme-prefixed CSS custom properties:

```css
:root {
  /* KO theme */
  --ko-surface-light: #c7c3c0;
  --ko-accent-orange: #FA5F28;

  /* Minimal theme */
  --minimal-white: #ffffff;
  --minimal-black: #000000;

  /* KR-11 theme */
  --kr-chassis: #e5e2dd;
  --kr-pad-mint: #7ee8c7;

  /* Brutalist theme */
  --brutalist-bg: #000;
  --brutalist-border: 4px solid #fff;
}
```

## Base geometry token — `--ui-radius` (#1594)

A theme's **border-radius is a base UI token it owns**, not something squared per
named-variant. Nuxt UI derives its whole radius scale from one token —
`--radius-sm: var(--ui-radius)`, `--radius-md: calc(var(--ui-radius) * 1.5)`,
`--radius-lg: calc(var(--ui-radius) * 2)` (a `UCard` = `rounded-lg`) — so setting
`--ui-radius` once re-shapes **every** rounded surface, including *calm/unmarked*
ones (a plain `variant="soft"` card, e.g. the kassa POS rows). Squaring only via a
theme's marker CSS (`.brutalist-card { border-radius:0 }`) reaches solely the
components using that named variant, leaving calm surfaces at Nuxt UI's default
`0.25rem` — the "themed chrome, rounded data rows" mismatch #1594 fixes.

**Every theme declares `--ui-radius`** in an ambient block scoped to **both**
activation paths (`[data-theme="x"]` app-preset + `.theme-x` switcher), next to its
`--ui-*` color tokens. Current values (rounded themes tie it to their own radius
token so `card = --ui-radius * 2` equals the theme's card/panel radius):

| Theme | `--ui-radius` | | Theme | `--ui-radius` |
|---|---|---|---|---|
| minimal, brutalist, gameboy, terminal, eink, blueprint, mtv | `0` | | ko | `calc(var(--ko-wrapper-radius) / 2)` |
| kr11 | `calc(var(--kr-card-radius) / 2)` | | braun | `calc(var(--braun-radius) / 2)` |
| riso | `1px` (card 2px) | | blackandwhite | *(unset — deliberate `0.25rem` pass)* |
| editorial | `0.375rem` (pill buttons set their own 100px) | | | |

**When adding a theme, set `--ui-radius`** — it's a base token, filled in first
(before the named-variant CSS). ⚠️ The crouton-admin **team-preset** path
(`applyThemeSettings`) sets `--ui-radius` **inline** on `<html>`, which beats a
theme's stylesheet rule; #1595 makes presets defer to the theme's token (the
inline set is kept only for the "custom" preset's radius slider).

## Complete base `--ui-*` token set per theme (#1597)

Radius is one token of a set. A theme owns its **whole** base semantic layer so
*calm/unmarked* surfaces read as the theme, not Nuxt UI's default slate. The
canonical set every theme declares (ambient block, both `[data-theme="x"]` +
`.theme-x`, both light **and** dark via #1395):

- **surfaces** `--ui-bg`, `--ui-bg-muted`, `--ui-bg-elevated`, `--ui-bg-accented`
- **text** `--ui-text-dimmed`, `--ui-text-muted`, `--ui-text-toned`, `--ui-text`, `--ui-text-highlighted`
- **border** `--ui-border`, `--ui-border-muted`, `--ui-border-accented`
- **geometry** `--ui-radius`

Prefer mapping onto the theme's **own** palette vars (e.g. minimal → its
`--minimal-gray-*` scale, brutalist → `var(--brutalist-paper)`) so the dual-scheme
flip is inherited for free — one declaration covers light + dark. Literal hex is
fine too but then the dark counterpart block must re-tune it. **`--ui-bg` (the base
surface) is easy to forget** — several themes set the muted/elevated variants but
not the base, leaving a `bg-default` surface Nuxt-UI-white; #1597 filled those.

**blackandwhite is the one deliberate exception** — it drives its palette from the
`neutral` color alias in its `app.config` (so `--ui-color-neutral-*` resolve the
default tokens to greys) rather than declaring explicit `--ui-*`; leave it stock.
When adding a theme, declare the full set (or, like bw, document why it derives them).

## Chrome vs data (#1333)

Themes style the **interaction chrome** — buttons, inputs, selects, textareas,
switches, badges, cards, separators — and deliberately leave **dense data
surfaces** (table rows, long forms' layout) calm and readable. Skeuomorphic
chrome on five hundred table cells is bad ergonomics and bad paint performance;
the hardware/print/CRT character belongs on the controls around the data. The
playground's `/crouton` page is the check: a generated-CRUD-shaped composition
(tabs, table, pagination, form with select/textarea/switch, edit modal) where
every theme must look intentional — themed chrome, calm table.

Coverage status (#1393, Themes 2.1): **11 of 12 themes cover the full
interaction-chrome set** — button, input, select, selectMenu, textarea, card,
badge, tabs, checkbox, radioGroup, alert (named variants) plus switch,
modal/slideover, toast, pagination (ambient). The exception is
**blackandwhite: a documented deliberate pass** — bw's design IS Nuxt UI's
standard variants under a strict neutral palette, so only buttons carry named
bw-* variants and everything else stays stock. UTable stays a deliberate pass
everywhere — it reads as a data surface.

## Component coverage mechanics (#1393)

Two mechanisms, chosen by whether the component has a `variant` dimension:

1. **Named variants** (tabs, checkbox, radioGroup, alert, select, selectMenu,
   textarea — plus the original button/input/card/badge set): register the
   theme-named variant in the layer app.config with marker classes per slot,
   wire the shared subtractive replacer on those slots, add the scalar
   `defaultVariants.variant` entry in `themes/configs/themeConfigs.ts`.
   Class naming is uniform across themes: `<p>-tabs-{list,trigger,indicator}`,
   `<p>-check-{box,indicator}`, `<p>-radio-{box,indicator}`,
   `<p>-alert(-title)` + `<p>-alert--{primary,warning,error,neutral}`.
   - **Tabs**: the sliding indicator is hidden (`display:none`) and active
     state lives on `[data-state="active"]` triggers — the pill/link
     positioning compoundVariants never fire for a named variant, and instant
     snaps fit the themes anyway.
   - **Alert**: color styling lives in compoundVariants keyed to the STANDARD
     variants, so a named variant starts blank — each theme supplies its own
     `{ color, variant }` compounds.
   - **Checkbox/radio**: the `color` dimension fires regardless of variant
     (`indicator: bg-primary` etc.) — that's why the indicator slot carries a
     marker class too, so the replacer can strip it.

2. **Ambient theme-scoped CSS** (USwitch, UModal/USlideover, UToast,
   UPagination — no `variant` dimension, so the marker-gated replacer can
   never fire): selectors scoped to BOTH activation paths —
   `[data-theme="x"] …` (app presets) and `.theme-x …` (useThemeSwitcher body
   class). Verified DOM hooks:
   - Switch: `button[role="switch"]` (+ `[data-state="checked"]`, thumb `> span`)
   - Dialogs (modal + slideover share chrome): `[role="dialog"][data-slot="content"]`,
     title `[role="dialog"] [data-slot="title"]`, plus `[data-slot="overlay"]`
   - Toast: `li[data-slot="base"]` — NOT `data-slot="root"`; the root slot's
     classes land on an `li` whose data-slot attr is `base`
   - Pagination: `nav[data-slot="root"] button`, current page
     `button[data-selected]` (buttons get explicit outline/solid variants from
     Pagination props, so named variants can't reach them)

   Toasts require the app to be wrapped in `<UApp>` (hosts the Toaster) — the
   playground got this in #1393.

## Second-tier coverage (#1458)

The rarer components, themed **only where a real app consumes them** — a
grep-confirmed consumer or a documented skip, never CSS on a component nothing
uses. The split (verified 2026-07-11):

- **Themed** — the three with real consumers, via the same two mechanics above:
  - **UCalendar** (crouton-core `Calendar.vue`, crouton-bookings `Calendar.vue`)
    — a **named variant** (`<p>-cal-{heading,head,cell}`) on the
    `headingLabel`/`headCell`/`cellTrigger` slots (all three carry markers +
    the replacer, because the `color` dimension fires on `headCell`/`cellTrigger`
    regardless of variant, exactly like checkbox). The named variant suppresses
    **all** of Nuxt UI's `data-selected`/`data-today` color compounds (they're
    keyed to the STANDARD variants), so each theme supplies its own state CSS on
    `.cal-cell[data-selected]`, `[data-today]:not([data-selected])`,
    `[data-highlighted]` (keyboard), and `[data-outside-view]` (dimmed) — skip a
    state and it renders invisible. Runtime scalar: `calendar.defaultVariants.variant`
    in `themeConfigs.ts` (set in **every** config entry, incl. default + bw, so a
    theme-switch never leaves a stale variant behind — the deepAssign rule).
  - **USlider** (crouton-layout `LayoutBreakpointAuthor.vue`) and **UColorPicker**
    (crouton-core `FormColorPicker.vue`) — **ambient CSS** (no `variant`
    dimension). DOM hooks: slider anchors on **`[data-slider-impl]`** (unique to
    USlider — the color picker also has a `track` slot, so an unqualified
    `[data-slot="track"]` would hit both), slots `track`/`range`/`thumb`; recolor
    the thumb ring via `--tw-ring-color`. Color picker is **chrome-only** (never
    tint the color surfaces): frame `[data-slot="selector"]` +
    `[data-color-picker-track]`, round-off `selectorThumb`/`trackThumb` (camelCase
    in the DOM). Both scoped to BOTH activation paths like the #1393 ambient set.
  - **UPinInput** (#1482 — crouton-sales volunteer login `Pos/Panel.vue` + admin
    event-PIN `SettingsTab.vue`, themed once #1480 made it a real consumer) — a
    **named variant** like `input`: it has a `variant` dimension + a `base` slot
    per cell, so each theme registers `pinInput.variants.variant.<p>.base` pointing
    at its existing `<p>-input-base` class (marker + replacer on `base`) — the
    cells reuse the theme's input look for **zero new CSS**; the square geometry
    comes from the size variant (no input-base class sets `width`, checked).
    Runtime scalar `pinInput.defaultVariants.variant` in `themeConfigs.ts`.
- **Documented skips** — no consumer anywhere in the repo, so stock (they still
  adapt to the theme via the `#1390` semantic `--ui-*` tokens):
  - **UInputTags**, **UCommandPalette** — zero consumers outside the playground
    `/matrix` zoo.
  - (**UPinInput** was a skip here until #1480 gave it real consumers — the issue's
    map guessed 2FA, but that form uses a plain `UInput`. Now themed, above.)

blackandwhite stays the deliberate stock pass here too (calendar runtime `solid`,
pinInput runtime `subtle` to match its stock inputs — no `bw-*` variants).

## Dual scheme (#1395) — every theme works in light AND dark

Every theme ships a **designed counterpart palette** for the scheme it wasn't
drawn in (never an auto-inversion): brutalist/mtv/riso go ink-flipped with
their accents intact, braun/ko/kr11 become their real-world black-unit
hardware, gameboy gets the backlit mod, eink a night-reading page, terminal
paper-mode, blueprint pencil-on-white. minimal is the negative; blackandwhite
was adaptive already.

Exception: editorial (#4520) is light-only by design; its `.dark` block repeats
the light values so an explicit dark preference still renders a readable white page.

Mechanics (uniform across themes):

1. **Palette flip**: theme custom properties are re-declared under the
   colorMode class on `<html>` — `.dark { --<p>-…: … }` for light-default
   themes, `.light { … }` for terminal/blueprint. Vars are theme-namespaced,
   so the blocks don't need `[data-theme]` scoping.
2. **Text-on-fill constants**: fills that stay the same in both schemes
   (shock yellow, neon pink, the orange dot, colored pads) get their own
   `--<p>-on-*` / `--<p>-accent-ink` constants so the text on them does NOT
   flip with ink/paper. This is the one audit that matters when adding a
   scheme: every `color:` that sits on a constant fill must use a constant.
3. **Semantic counterpart block**: each theme's #1390 `--ui-*` block gets a
   scheme-scoped sibling (`[data-theme="x"].dark body, .dark body.theme-x`)
   tuned to the counterpart paper.
4. **No literal surface colors**: `#fff`-style literals were replaced by
   `--<p>-surface` vars so raised surfaces flip too.

**The scheme pin is a DEFAULT now (#1395, was a lock in #1387):**
`ThemeConfig.colorMode` is applied only while the user's preference is
`'system'` — an explicit light/dark choice (the nav toggle) always wins, in
both `useThemeSwitcher.setTheme` and crouton-admin's `applyThemeSettings`.

## Nuxt UI Theming Pattern

The key insight for Nuxt UI 4 theming:

1. **Register variant** in `variants.variant` object (can be empty string)
2. **Apply styles** via `compoundVariants` array matching variant + color
3. **Use CSS classes** rather than inline Tailwind for complex effects

```ts
// app.config.ts
export default defineAppConfig({
  ui: {
    button: {
      variants: {
        variant: {
          ko: ''  // Register 'ko' as valid variant
        }
      },
      compoundVariants: [
        {
          color: 'primary',
          variant: 'ko',
          class: 'ko-bezel ko-bezel--orange'  // Apply CSS classes
        }
      ]
    }
  }
})
```

### Three theming modes: additive (variants), subtractive (replacers), unstyled

The pattern above is **additive** — a named `variant` + `compoundVariants` *add*
CSS classes on top of Nuxt UI's defaults, which still get merged in via
`tailwind-merge`. You can override conflicting utilities, but you **cannot remove**
a default (rounded/shadow/ring), which is why the older theme CSS leans on
`!important` to win the specificity war.

**Nuxt UI ≥ 4.9 ([PR #6562](https://github.com/nuxt/ui/pull/6562)) adds the missing
"subtract" lever:** a slot value can be a `(defaults) => classes` **function** that
**replaces** the slot's resolved defaults instead of merging onto them (a string
still merges). It works in `app.config.ui`, the per-instance `:ui` prop, and
`<UTheme>`. Because the function receives the *fully resolved* default string, you
can transform rather than blank it (keep layout, drop only decorative utilities):

```ts
// any theme's app.config.ts — the SHARED marker-gated replacer (#1304)
import { subtractThemeDefaults } from '../lib/subtractive'

export default defineAppConfig({
  ui: { button: { slots: { base: subtractThemeDefaults } } }
})
```

**All the themes use one shared replacer: `lib/subtractive.ts` (#1304).** It is
**marker-gated**: the resolved string it receives contains the theme's own marker
classes (`ko-bezel`, `kr-pad`, `bw-solid`, `minimal-btn`, …) injected by that
theme's variants, so one function detects *which* theme is in play and applies
that theme's subtraction set — and passes unmarked (default-theme) renders
through untouched. This is what makes a global replacer safe in a MULTI-theme
app (the playground): each theme only subtracts under its own markers. Per-theme
sets: `minimal` drops decorative only (rounded/shadow/ring, the #364 behaviour);
`ko`/`kr11` also own color, motion and typography; `bw` keeps Nuxt UI's rounding
and text sizes. **`focus-visible:` classes are never stripped** (no theme ships
its own button focus styles — a11y guard; minimal predates the guard).
Result: the theme CSS needs **no `!important`** (three deliberate `padding`
exceptions remain — spacing utilities are never stripped — each commented).

There is also a **third, nuclear lever**: the module-level `ui: { theme: { unstyled:
true } }` (`nuxt.config.ts`). Where a replacer subtracts *some* classes on the slots
you name, `unstyled` blanks **every** slot/variant/compoundVariant class of **every**
component, app-global, at theme-template generation time — before any
`app.config`/`:ui` override runs. Only `class=`, the `:ui` prop, and `app.config.ui`
survive (verified against `@nuxt/ui@4.9.0` dist — `module.d.mts` +
`applyUnstyled()`).

**Hard constraints (verified against `@nuxt/ui` `dist/runtime/utils/tv.ts` and
`dist/module.d.mts`):**

| | Additive (variant) | Subtractive (replacer) | Unstyled (`theme.unstyled`) |
|---|---|---|---|
| Where read | `variants` / `compoundVariants` | top-level `base`/`slots`, per-instance `:ui`, `<UTheme>` | `nuxt.config.ts` module option (app-global) |
| Scope | per **named variant** (opt-in: `variant="minimal"`) | **global** to every instance / a `<UTheme>` subtree / one component | **global** — every component, every slot, no opt-out per-component |
| Can subtract defaults | ❌ merge-only | ✅ replaces named slots | ✅ blanks everything, incl. **structural/layout** classes (overlay positioning, floating placement) |
| Runtime theme switching (`ThemeSwitcher`) | ✅ per-component `:variant` | ⚠️ a global `app.config` replacer can't be switched off per-component; use `<UTheme>` for a switchable subtree | ❌ build-time, app-global — no runtime toggle |
| Re-supply burden | none (opt-in) | low — only the slots you target | **high** — every component you use needs its base look **and** any structural CSS (positioning, z-index, centering) re-supplied by hand |

- **Replacers are NOT variant-scoped.** `extractDirectives` only reads top-level
  `base`/`slots` — a function inside `variants.variant.minimal.base` is ignored. So
  subtractive theming is a *global/subtree/per-instance* tool, orthogonal to the
  variant system; the two modes coexist (every theme's button uses both).
- **Keep replacers pure & deterministic** so SSR and client compute the same string
  (no hydration mismatch) — the original reason this package avoided base overrides.
- **The defu double-role gotcha (#1304):** Nuxt merges layered app.configs with
  defu's *fn* variant, which treats a FUNCTION value as a merger and CALLS it with
  the lower layer's value. Several layers assign the shared replacer to the same
  slot key, so `subtractThemeDefaults` guards: called with a non-string (merge
  time) it returns itself, so the merged value stays the replacer. Any new
  replacer-style function in an app.config needs the same guard.
- **Multi-theme apps are safe** with the shared replacer because of marker gating
  (above). A *custom, un-gated* replacer is still global — gate it on a marker
  class or scope it with `<UTheme>`.

#### `unstyled: true` — measured re-supply cost (spike #1305)

Spiked in `sandboxes/unstyled-spike` (throwaway, human-eyeball — see
`sandboxes/CLAUDE.md`) against `UButton`, `UInput`, `UCard`, `USeparator`, `UModal`,
`UDropdownMenu`. Findings:

- **Decorative components** (`UButton`, `UInput`, `UCard`, `USeparator`) lose *only*
  look — padding/border/color/focus-ring. Bounded, one-time cost: write a `:ui.base`
  (or a shared CSS class) per component the theme actually uses.
- **Structural components** (`UModal`, `UDropdownMenu`) lose **layout mechanics**,
  not just look — `UModal`'s overlay loses `fixed inset-0` + centering (it won't
  even visually cover the page without both re-supplied); `UDropdownMenu`'s content
  loses `position`/`z-index`/floating placement (it renders in-flow, pushing page
  content down, instead of floating). This is a **materially higher, easy-to-miss**
  cost than the decorative case — a theme author restyling only colors/spacing will
  ship a broken modal/dropdown unless they know to check every overlay/floating
  component specifically.
- **Re-supply checklist** (what you must bring back, per component class):
  - Decorative (`Button`/`Input`/`Card`/`Separator`): base look — padding, border,
    color, hover/focus state.
  - Structural (`Modal`/`Drawer`/`Popover`/`DropdownMenu`/`Tooltip`/anything
    portal'd or floating): the above **plus** overlay positioning (`fixed inset-0` +
    backdrop), content centering/placement, and `z-index` stacking. Budget real time
    for these, not a quick pass.

**Recommendation:** `unstyled: true` is **not** a good default for a new theme. Its
re-supply burden is unbounded (every component the app touches, forever, as new
ones are used) and it silently breaks structural components in ways a
look-focused pass won't catch. Prefer the **subtractive replacer** pattern (this
section, above) for new "own the whole look" themes — it targets only the slots
a theme actually cares about and leaves structural/layout classes alone by default.
Reserve `unstyled: true` for a narrow, deliberate case: a theme that is *itself* a
full design system re-implementation (e.g. a headless-UI wrapper) with the budget
to own every structural class up front — not a routine crouton theme.

Spikes: #364 (replacer), #1305 (unstyled); rollout to all themes: #1304.

### Presets for apps (`themes/configs/presets.ts`) — #1332

`THEME_PRESET_REGISTRY` derives an admin-facing preset per theme (label,
description, preview swatches, scalars-only `ui` payload, and a `checkVariant`
whose presence in the built app config proves the theme's layer is extended).
crouton-admin's team Look-and-Feel picker consumes it via
`useAvailableThemePresets()` — add a theme here, and every app that extends its
layer gets it in the picker automatically. Never add arrays to the payload
(next section).

### Runtime switching swaps SCALARS only (deepAssign hazard) — #1304

`updateAppConfig()` merges with Nuxt's `deepAssign`, which merges **arrays by
index** — a runtime write to `compoundVariants` overwrites whatever entries sit
at those indices in the built config (this silently broke the named variants on
every switch). Hence the split:

- **Layer app.config (build-time, merge-safe):** ALL classes — named variants
  (`ko`, `kr11`, `minimal*`, `bw-*`) + their `compoundVariants` + replacers.
- **`themes/configs/themeConfigs.ts` (runtime):** scalar leaves only —
  `colors.*` and `<component>.defaultVariants.variant`, pointing plain
  variant-less usage at the theme's named variant. Every config sets EVERY key
  the swap owns, so switching A → B never leaves A's value behind.

Consequences: a plain `<UButton>` follows the active theme; an **explicit**
`variant="outline"` is the author's literal choice and stays default-styled —
use `useThemeSwitcher().getVariant('outline')` to follow the theme (`ko-outline`,
`bw-outline`, …). `blackandwhite` registers **named `bw-*` variants** (it no
longer overrides the standard variant slots, which used to bleed into every
other theme in a multi-theme app) and sets its own layer
`defaultVariants.variant: 'bw-solid'` so single-theme bw apps still need no
runtime. The theme restore from localStorage runs **onMounted** (never during
setup — the server can't know localStorage, so a setup-time restore is a
guaranteed hydration mismatch). And in `ThemeSwitcher.vue`, per-item slot names
are prefixed `theme-<name>` — a slot literally named `default` overrides the
dropdown's trigger slot (the chip froze on "Default" forever).

## Dev workflow — the playground (#1306)

`packages/crouton-themes/playground/` is a **private, in-package** Nuxt app (never
published — the package's `files` whitelist in `package.json` never lists it) that
doubles as:

- **The daily dev surface.** It `extends` every theme layer via **relative paths**
  (`../themes`, `../ko`, `../minimal`, `../kr11`, `../blackandwhite`) instead of the
  package's own subpath `exports`, so editing any theme's `main.css` / `app.config.ts`
  hot-reloads instantly — no build step, no reinstall.
- **The theme gallery** used as the shared sign-off surface (ui-proposal, #307) for
  every theme this epic (#1303) touches — one preview URL, every theme side-by-side,
  instead of one sandbox per theme.

```bash
pnpm --filter crouton-themes-playground dev   # http://localhost:3031
```

The showcase page renders one set of themed components (buttons, inputs, card,
separator, badge, switch, dropdown, modal) plus `<ThemeSwitcher>`; flipping the
switcher restyles the whole page live via `useThemeSwitcher()`'s `updateAppConfig()`
swap — nothing is re-implemented per theme.

It **supersedes** the old `sandboxes/minimal-theme-demo` (single-theme, #368/#380),
retired in the same change that added the playground.

**Workspace glob:** `packages/*` in `pnpm-workspace.yaml` is one level only — the
playground is registered via an extra `packages/*/playground` entry, or `pnpm install`
won't pick it up.

## Dependencies

- **Peer deps**: `@nuxt/ui ^4.0.0`, `nuxt ^4.0.0`
- **No runtime deps** - themes are pure CSS/config

## Testing

```bash
# Test in the playground (all themes, one page)
pnpm --filter crouton-themes-playground dev

# Or in ko-ui app
cd apps/ko-ui
pnpm dev

# Typecheck
pnpm --filter crouton-themes-playground typecheck
```

## File Size Considerations

- Keep fonts optimized (subset if possible)
- Avoid importing entire icon sets
- Each theme should be < 50KB (excluding fonts)
