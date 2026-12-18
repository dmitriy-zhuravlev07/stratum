import { Component, type ErrorInfo, type ReactNode } from 'react'

/*
 * When something fails to draw, React drops everything it was drawing. These boundaries keep the
 * damage local: a page that fails (its code did not download on a poor connection, or a release
 * replaced it while the tab was open) leaves the header and the map alone, and says so in the
 * words and look of the "not on the map" page. Reloading is what helps in both of those cases.
 */

interface Props {
  children: ReactNode
  /** what failed, for the message: "This page" or "Stratum" */
  what: string
}

export class Crash extends Component<Props, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack)
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <main className="page">
        <div className="page__inner nf">
          <h1 className="nf__title">Something went wrong</h1>
          <p className="nf__lead">{this.props.what} couldn’t be shown. Reloading usually helps: a new version may have come out, or the connection dropped for a moment.</p>
          <div className="nf__ways">
            <button className="btn btn--primary" type="button" onClick={() => location.reload()}>
              Reload
            </button>
            <a className="btn btn--ghost" href="/">
              Back to the live map
            </a>
          </div>
        </div>
      </main>
    )
  }
}
