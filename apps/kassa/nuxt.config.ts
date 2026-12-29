import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const cfStubs = resolve(__dirname, 'server/utils/_cf-stubs')

// The Workers stubs only apply to the Cloudflare build (cloudflare-pages OR the
// cloudflare_module Workers preset). On the node-server target (venue/Pi) we keep
// the real deps so passkeys etc. work.
const preset = process.env.NITRO_PRESET ?? 'cloudflare-pages'
const isCloudflare = preset.startsWith('cloudflare')

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  // See apps/velo/nuxt.config.ts — crouton-devtools is what installs the review
  // overlay under the `NUXT_PUBLIC_CROUTON_REVIEW` gate; without it a review
  // preview has nothing to pin a comment on (#2073). Gates itself off in a
  // normal production build.
  modules: ['@fyit/crouton-devtools'],
  css: ['~/assets/css/main.css'],
  compatibilityDate: '2025-07-15',
  // Nuxt 5 mode, still on Nuxt 4 (epic #5436)
  future: { compatibilityVersion: 5 },
  // Keep server auto-imports on; Nuxt 5 mode flips the default off (#5437)
  experimental: { nitroAutoImports: true },
  devtools: { enabled: true },
  devServer: { port: 3007 },
  extends: [
    '@fyit/crouton-core',
    '@fyit/crouton-layout',
    // Email sender (Resend) — provides the crouton:auth:email listener that
    // actually delivers team invites / verification mail. Without this layer the
    // hook fires and gets logged, but nothing sends (fanfare had no sender at
    // all before this). API key comes from the NUXT_EMAIL_RESEND_API_KEY worker
    // secret; from/brand are configured below.
    '@fyit/crouton-email',
    '@fyit/crouton-i18n',
    '@fyit/crouton-charts',
    '@fyit/crouton-pages',
    '@fyit/crouton-printing',
    '@fyit/crouton-sales',
    // Activity log (Activité admin page + crouton:operation sink) — same as velo (#4769).
    '@fyit/crouton-events',
    // Base themes layer: ships the runtime switcher (useThemeSwitcher +
    // themeProvider plugin), which populates the pill's theme quick-select and
    // the CV-menu Theme submenu. The preset layers below are CSS/variants only.
    // (It also re-pulls ko/minimal/kr11, which dedupe against the entries below.)
    '@fyit/crouton-themes/themes',
    // Theme layers under test (#1303/#1332): the team Look-and-Feel presets
    // inject ko-*/bw-* classes at runtime, but without these layers the CSS
    // behind those classes never ships — presets were palette-only before.
    '@fyit/crouton-themes/ko',
    '@fyit/crouton-themes/blackandwhite',
    '@fyit/crouton-themes/minimal',
    '@fyit/crouton-themes/kr11',
    '@fyit/crouton-themes/brutalist',
    '@fyit/crouton-themes/mtv',
    '@fyit/crouton-themes/terminal',
    '@fyit/crouton-themes/braun',
    '@fyit/crouton-themes/gameboy',
    '@fyit/crouton-themes/riso',
    '@fyit/crouton-themes/eink',
    '@fyit/crouton-themes/blueprint',
    '@fyit/crouton-themes/editorial',
  ],
  appConfig: {
    croutonApps: {
      sales: {
        landingRoute: {
          path: '/sales/events',
          label: 'sales.title',
          icon: 'i-lucide-shopping-cart'
        }
      }
    }
  },
  // node-server (venue/Pi) target: NuxtHub's defaults write the build machine's
  // ABSOLUTE `.data` path into the bundle (db url + blob dir), so a downloaded
  // bundle can't open its database anywhere else. Relative paths resolve against
  // the service's WorkingDirectory (/opt/fanfare for install.sh, apps/kassa for
  // deploy/pi/setup.sh). Cloudflare keeps the D1 default untouched. (#5844)
  hub: {
    db: isCloudflare
      ? 'sqlite'
      : { dialect: 'sqlite' as const, connection: { url: 'file:.data/db/sqlite.db' } },
    kv: true,
    ...(isCloudflare ? {} : { blob: { driver: 'fs' as const, dir: '.data/blob' } })
  },
  // node-server (venue/Pi) target: the Pi may have no internet, so every icon the
  // code names goes into the app itself. Without this the browser fetches icons
  // from api.iconify.design: @nuxt/icon 2.6.3 only points it at the Pi's own
  // /api/_nuxt_icon when @iconify/vue's default sources are all iconify.design,
  // and @iconify/vue 5.0.5 also lists simplesvg/unisvg — so the order-history
  // button stayed blank on the till (#5964). Scans every layer (the packages'
  // .vue and .ts, e.g. app.config icons). Cloudflare keeps fetching on demand.
  ...(isCloudflare ? {} : { icon: { clientBundle: { scan: { globInclude: ['**/*.{vue,ts}'] } } } }),

  // Disable OG Image to reduce bundle size for Cloudflare (saves ~4MB)
  ogImage: { enabled: false },
  // og:site_name + schema-org site name — Site Config v4 no longer infers it
  site: { name: 'Kassa' },

  // Disable passkeys for Cloudflare Workers (tsyringe incompatibility)
  croutonAuth: {
    methods: {
      passkeys: false
    },
    // No public landing page — '/' bounces signed-out users back to login,
    // so the auth modal's "Go home" button would strand them on a spinner.
    ui: {
      showGoHome: false
    }
  },

  // Runtime config:
  // - printApiKey: shared key the polling spooler uses
  // - print.enabled: gate that controls whether order POST enqueues print jobs
  // - cloudSyncSecret: shared secret the Pi pusher (#177) presents to the cloud
  //   D1 ingest (#178). Empty by default = fail-closed (ingest rejects all).
  // Override via NUXT_CROUTON_SALES_PRINT_API_KEY / NUXT_CROUTON_SALES_PRINT_ENABLED /
  // NUXT_CROUTON_SALES_CLOUD_SYNC_SECRET.
  runtimeConfig: {
    croutonSales: {
      printApiKey: '1234',
      cloudSyncSecret: '',
      print: { enabled: true }
    },
    // Transactional email (crouton-email → Resend). The API key is injected at
    // runtime from the NUXT_EMAIL_RESEND_API_KEY worker secret; the sender is a
    // verified Resend domain (messages.friendlyinter.net).
    email: {
      from: 'noreply@messages.friendlyinter.net',
      fromName: 'Kassa'
    }
  },

  // Cloudflare Workers deployment — the preset is supplied at build time via
  // NITRO_PRESET (cloudflare_module in cf:deploy/cf:preview; node-server for the
  // Pi target). Not pinned here so the same config serves both targets.
  nitro: {
    sourceMap: false,
    alias: isCloudflare
      ? {
          '@better-auth/passkey/client': resolve(cfStubs, 'client'),
          '@better-auth/passkey': cfStubs,
          'tsyringe': cfStubs,
          'reflect-metadata': cfStubs,
          '@peculiar/x509': cfStubs,
          '@simplewebauthn/server': cfStubs,
          'papaparse': cfStubs
        }
      : {},
    // node-server (venue/Pi) target: Nitro's externalizer mangles drizzle-orm in
    // this pnpm monorepo — it misses the `drizzle-orm/libsql` driver subpath and
    // emits broken absolute pnpm-store paths for drizzle's internal cross-imports,
    // so `node .output/server` dies with ERR_MODULE_NOT_FOUND. Inline the whole of
    // drizzle-orm so Rollup bundles it self-contained into the server chunk (only
    // the imported subpaths — core + libsql — are pulled in; the unused mysql/pg
    // drivers are not). @libsql/client stays external and traces fine. The
    // Cloudflare build uses D1 (no libsql) so it's scoped out by isCloudflare. (#798)
    // Also inlined (#5844), each because the bundle otherwise can't start
    // outside the checkout:
    // - @nuxthub/db: external virtual module that re-imports server/db/schema.ts,
    //   which imports a workspace package — kept as a bare name the bundle
    //   doesn't ship.
    // - @fyit/crouton-events: that workspace package (`Cannot find package
    //   '@fyit/crouton-events'`).
    // - @iconify/utils: same pnpm-path stripping as drizzle-orm — chunks import
    //   `../../@iconify+utils@…/node_modules/@iconify/utils/lib/…` files that
    //   don't exist.
    externals: isCloudflare
      ? {}
      : { inline: ['drizzle-orm', '@nuxthub/db', '@fyit/crouton-events', '@iconify/utils'] }
  }
})