import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { getRequestListener } from '@hono/node-server'
import { app } from './server/app.ts'

// The proxy runs inside Vite's own server, in dev and in `vite preview`: one origin, no CORS.
function proxy(): Plugin {
  const listener = getRequestListener(app.fetch)
  // returns nothing on purpose: a function returned from these hooks is run by Vite as a late middleware
  const mount = (server: { middlewares: { use: (fn: (req: any, res: any, next: () => void) => void) => void } }) => {
    server.middlewares.use((req, res, next) => (req.url?.startsWith('/api/') ? listener(req, res) : next()))
  }
  return { name: 'stratum-proxy', configureServer: mount, configurePreviewServer: mount }
}

// The site's own address, set when building for hosting: SITE_URL=https://example.org npm run build.
// Link previews (Telegram, Slack, X…) need the picture's full address, and a sitemap needs full
// addresses too; without it the build still works, with relative ones and no sitemap.
function site(): Plugin {
  const url = process.env.SITE_URL?.replace(/\/+$/, '')
  const pages = ['', 'flights', 'airports', 'insights', 'alerts', 'about']
  return {
    name: 'stratum-site',
    apply: 'build',
    transformIndexHtml(html) {
      if (!url) {
        this.warn('SITE_URL is not set: link previews will have no picture on most sites')
        return html
      }
      return html
        .replace('content="/og.png"', `content="${url}/og.png"`)
        .replace('<meta property="og:type"', `<link rel="canonical" href="${url}/" />\n    <meta property="og:url" content="${url}/" />\n    <meta property="og:type"`)
    },
    generateBundle() {
      const robots = ['User-agent: *', 'Allow: /', 'Disallow: /api/', ...(url ? ['', `Sitemap: ${url}/sitemap.xml`] : [])]
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: robots.join('\n') + '\n' })
      if (!url) return
      const locs = pages.map((p) => `  <url><loc>${url}/${p}</loc></url>`).join('\n')
      this.emitFile({
        type: 'asset',
        fileName: 'sitemap.xml',
        source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${locs}\n</urlset>\n`,
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), proxy(), site()],
  // styleboard.html and prototype.html are local working pages (not in the repository): served in dev
  // when present, never part of the build
  build: {
    rolldownOptions: {
      // the map engine apart: it changes far less often than the app, so it stays in the cache
      output: { codeSplitting: { groups: [{ name: 'maplibre', test: /node_modules[\\/]maplibre-gl/ }] } },
    },
    chunkSizeWarningLimit: 1100, // maplibre alone is ~1 MB (270 kB gzip)
  },
  worker: { format: 'es' },
  // Polling: the native watcher on this drive sometimes misses rapid successive saves.
  server: {
    port: 5190,
    strictPort: true,
    watch: { usePolling: true, interval: 150 },
  },
})
