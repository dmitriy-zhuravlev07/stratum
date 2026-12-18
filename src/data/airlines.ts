/* Airlines from the reference file (OpenFlights, ODbL), loaded once on first use. */

export interface Airline {
  icao: string
  iata: string
  name: string
  /** radio callsign: "SPEEDBIRD" */
  callsign: string
  country: string
}

interface AirlinesFile {
  n: number
  icao: string[]
  iata: string[]
  name: string[]
  callsign: string[]
  country: string[]
}

export interface Airlines {
  byIcao: Map<string, Airline>
  /** by ICAO or IATA code first, then by name or radio callsign */
  search(q: string, limit?: number): Airline[]
}

let loading: Promise<Airlines> | null = null

export function loadAirlines(): Promise<Airlines> {
  loading ??= fetch('/data/airlines.json')
    .then((r) => (r.ok ? (r.json() as Promise<AirlinesFile>) : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then((f) => {
      const list: Airline[] = f.icao.map((icao, i) => ({ icao, iata: f.iata[i], name: f.name[i], callsign: f.callsign[i], country: f.country[i] }))
      const byIcao = new Map(list.map((a) => [a.icao, a]))
      return {
        byIcao,
        search(q: string, limit = 4) {
          const up = q.trim().toUpperCase()
          if (up.length < 2) return []
          const hits: { a: Airline; score: number }[] = []
          for (const a of list) {
            let score = 0
            if (a.icao === up || a.iata === up) score = 3
            else if (a.name.toUpperCase().startsWith(up) || a.callsign.startsWith(up)) score = 2
            else if (up.length >= 4 && a.name.toUpperCase().includes(up)) score = 1
            if (score) hits.push({ a, score })
          }
          return hits.sort((x, y) => y.score - x.score || x.a.name.localeCompare(y.a.name)).slice(0, limit).map((h) => h.a)
        },
      }
    })
    .catch((e) => {
      loading = null
      throw e
    })
  return loading
}
