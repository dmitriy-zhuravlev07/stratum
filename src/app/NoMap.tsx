import { PageLink } from './Header'

/*
 * When the browser cannot draw the map. MapLibre and the aircraft layer need WebGL 2: without it
 * there is no map, and since the map's engine is also what gathers the live data for every page,
 * no pages either, except About. Said plainly, with what usually fixes it.
 */

/** asked once, at start; the test context is let go at once (browsers allow only a few) */
export function canDrawMap() {
  if (import.meta.env.DEV && new URLSearchParams(location.search).get('sim') === 'nogl') return false
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
    return gl != null
  } catch {
    return false
  }
}

export function NoMap() {
  return (
    <main className="page nomap">
      <div className="page__inner nf">
        <h1 className="nf__title">The map can’t start in this browser</h1>
        <p className="nf__lead">
          Stratum draws the map and every aircraft on it with WebGL&nbsp;2, and this browser has it turned off or doesn’t offer it.
        </p>
        <ul className="nomap__fixes">
          <li>
            Turn on <strong>hardware acceleration</strong>: in Chrome and Edge it is under Settings → System, in Firefox under Settings → Performance.
          </li>
          <li>Update the browser, or open Stratum in a current Chrome, Edge, Firefox or Safari.</li>
        </ul>
        <div className="nf__ways">
          <button className="btn btn--primary" type="button" onClick={() => location.reload()}>
            Try again
          </button>
          <PageLink page="about" className="btn btn--ghost">
            About Stratum
          </PageLink>
        </div>
      </div>
    </main>
  )
}
