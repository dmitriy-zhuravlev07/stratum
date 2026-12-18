// Records commonly flown civil aircraft types from the adsb.lol API for the offline fallback.
// Run: npm run snapshot
import { randomUUID } from 'node:crypto'
import { rename, rm, writeFile } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { adsbLolType, type Picture, SourceError } from '../server/sources.ts'
import { encodeFeed, type Aircraft } from '../shared/feed.ts'

const types = [
  'A319', 'A320', 'A321', 'A20N', 'A21N', 'A333', 'A359',
  'B738', 'B739', 'B38M', 'B77W', 'B789',
  'BCS3', 'E75L', 'E190', 'AT76', 'C172', 'B350',
]

async function captureType(type: string): Promise<Picture> {
  try {
    return await adsbLolType(type)
  } catch (error) {
    if (!(error instanceof SourceError) || error.status !== 429) throw error
    const seconds = Number(error.retryAfter)
    if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 60) throw error
    console.log(`adsb.lol rate limit. Waiting ${seconds + 1}s before retrying ${type}.`)
    await wait((seconds + 1) * 1000)
    return adsbLolType(type)
  }
}

const pictures: Picture[] = []
for (const type of types) pictures.push(await captureType(type))

const capturedAt = Math.max(...pictures.map((picture) => picture.t))
const byHex = new Map<string, { aircraft: Aircraft; fix: number }>()
for (const picture of pictures) {
  for (const aircraft of picture.list) {
    const fix = picture.t - aircraft.ageS
    const previous = byHex.get(aircraft.hex)
    if (!previous || fix > previous.fix) byHex.set(aircraft.hex, { aircraft, fix })
  }
}
const aircraft = [...byHex.values()].map((entry) => entry.aircraft)
if (!aircraft.length) throw new Error('adsb.lol returned no positions for the snapshot')

const feed = encodeFeed('snapshot', capturedAt, aircraft)
feed.sent = capturedAt
const json = JSON.stringify({
  ...feed,
  captureStartedAt: Math.min(...pictures.map((picture) => picture.t)),
  attribution: {
    name: 'adsb.lol',
    source: 'https://www.adsb.lol/docs/open-data/api',
    license: 'https://opendatacommons.org/licenses/odbl/1-0/',
  },
})
const output = new URL('../public/data/snapshot.json', import.meta.url)
const temporary = new URL(`snapshot.${randomUUID()}.local`, output)
try {
  await writeFile(temporary, `${json}\n`, { flag: 'wx' })
  await rename(temporary, output)
} finally {
  await rm(temporary, { force: true })
}

const airborne = aircraft.filter((a) => !a.onGround).length
console.log(`${aircraft.length} aircraft (${airborne} airborne), ${new Date(capturedAt * 1000).toISOString()}, ${Math.round(json.length / 1024)} KB`)
