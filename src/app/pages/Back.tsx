import { type Page, useApp } from '../store'
import { Icon } from '../ui/kit'

/**
 * Back, on a narrow screen where the sections menu hides which section a page belongs to. It goes
 * where the reader came from inside Stratum (a history entry Stratum pushed is marked), else up to
 * the section the page lives in.
 */
export function Back({ up }: { up: Page }) {
  return (
    <button
      className="btn btn--quiet btn--sm page__back-btn"
      type="button"
      onClick={() => {
        if ((history.state as { stratum?: boolean } | null)?.stratum) history.back()
        else useApp.getState().setPage(up)
      }}
    >
      <Icon name="back" sm />
      Back
    </button>
  )
}
