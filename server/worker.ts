import { app } from './app.ts'

/*
 * The proxy on Cloudflare Workers (wrangler.jsonc). Static files never get here: only /api/* does.
 *
 * Workers run in many copies at once, but the cache, the pacing and the daily quotas in app.ts live
 * in memory and assume one process. So the whole proxy runs inside a single Durable Object, and
 * every request goes to that one.
 */

interface Env {
  PROXY: {
    idFromName(name: string): unknown
    get(id: unknown): { fetch(req: Request): Promise<Response> }
  }
}

export class Proxy {
  fetch(req: Request) {
    return app.fetch(req)
  }
}

export default {
  fetch(req: Request, env: Env) {
    const headers = new Headers(req.headers)
    // The visitor's address as Cloudflare saw it, replacing whatever the visitor sent; app.ts reads
    // it because wrangler.jsonc sets TRUST_PROXY=1.
    headers.set('X-Forwarded-For', req.headers.get('CF-Connecting-IP') ?? '')
    // Cloudflare compresses answers itself; without this app.ts would do it a second time.
    headers.delete('Accept-Encoding')
    return env.PROXY.get(env.PROXY.idFromName('proxy')).fetch(new Request(req, { headers }))
  },
}
