export default defineNuxtConfig({
  ssr: false,
  compatibilityDate: '2026-01-01',
  modules: ['@nuxt/ui'],
  css: ['~/assets/main.css'],
  app: {
    baseURL: process.env.PAGES_BASE_PATH || '/',
    head: {
      title: 'chat-panel',
      htmlAttrs: { lang: 'en' },
      meta: [{ name: 'description', content: 'A minimalistic LLM chat panel using OpenRouter APIs.' }]
    }
  }
})
