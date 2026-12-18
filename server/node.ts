import { serve } from '@hono/node-server'
import { app } from './app.ts'

// The proxy on its own, for hosting: node server/node.ts (Node 22.18+ runs TypeScript directly).
// PORT sets the port; ALLOWED_ORIGIN limits which site may call it; OPENSKY_CLIENT_ID and
// OPENSKY_CLIENT_SECRET turn on a free OpenSky account; RATE_LIMIT_PER_MIN (120) caps one visitor's
// requests a minute, and TRUST_PROXY=1 takes the visitor's address from X-Forwarded-For.
const port = Number(process.env.PORT ?? 8787)
serve({ fetch: app.fetch, port }, (info) => console.log(`Stratum proxy on http://localhost:${info.port}/api/status`))
