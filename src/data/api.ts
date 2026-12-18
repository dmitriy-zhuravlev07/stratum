/**
 * Where the proxy lives. Empty when it is served by the same site (dev, `vite preview`, or a host
 * that forwards /api); set VITE_API_BASE=https://proxy.example.org at build time when the site and
 * the proxy are hosted apart.
 */
export const API = ((import.meta.env.VITE_API_BASE as string | undefined) ?? '').replace(/\/+$/, '')
