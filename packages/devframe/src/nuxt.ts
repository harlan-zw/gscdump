import type { NuxtModule } from '@nuxt/schema'
import type { GscdumpDevframeOptions } from './index'
import { addVitePlugin, defineNuxtModule, tryResolveModule } from '@nuxt/kit'

export interface ModuleOptions extends GscdumpDevframeOptions {
  /** Set false to skip the Search Console dock. */
  enabled?: boolean
}

declare module '@nuxt/schema' {
  interface NuxtConfig {
    gscdump?: Partial<ModuleOptions>
  }
  interface NuxtOptions {
    gscdump: ModuleOptions
  }
}

/** Mount the Search Console dock in Nuxt DevTools during development. */
const module: NuxtModule<ModuleOptions> = defineNuxtModule<ModuleOptions>({
  meta: {
    name: '@gscdump/devframe/nuxt',
    configKey: 'gscdump',
    compatibility: { nuxt: '^4.5.0 || ^5.0.0-0' },
  },
  defaults: { enabled: true },
  async setup({ enabled, ...options }, nuxt) {
    const devtools = nuxt.options.devtools
    if (!enabled || !nuxt.options.dev || devtools === false || (typeof devtools === 'object' && devtools.enabled === false))
      return

    // Nuxt 5 can enable onboarding before the optional Vite peer is installed.
    if (!await tryResolveModule('@vitejs/devtools-kit/node', import.meta.url))
      return

    addVitePlugin(async () => {
      // Keep the optional DevTools peer out of skipped module paths.
      const { gscdump } = await import('./vite')
      return gscdump(options)
    })
  },
})

export default module
