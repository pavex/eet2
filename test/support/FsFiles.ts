import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { inflateRawSync } from 'node:zlib'


// Public test files of Finanční správa, downloaded once into test/.cache (not committed).
const BASE_URL = 'https://eet.gov.cz/assets/cs/cmsmedia/pro-vyvojare/'
const PLAYGROUND_ZIP = 'CAEET_Playground_2026_v1.zip'
/** Folder of the downloaded files. */
export const CACHE_DIR = join(import.meta.dirname, '..', '.cache')
/** EIČ of the playground certificate the tests use. */
export const PLAYGROUND_EIC = 'CZ00000019'
/** Its .p12 file. */
export const PLAYGROUND_P12 = join(CACHE_DIR, `CA_EET-Playground-${PLAYGROUND_EIC}.p12`)
/** Password of all playground certificates. */
export const PLAYGROUND_PASSWORD = 'aaaa1111'
/** The FS sample request, signed by FS. */
export const SAMPLE_REQUEST = join(CACHE_DIR, 'CZ683555118.eet.v4.req.xml')
/** A real confirmation from the Playground, signed by GFŘ. */
export const RESPONSE_OK = join(import.meta.dirname, 'fixtures', 'response-ok.xml')


/** Downloads the FS test files into CACHE_DIR unless they are there already. */
export async function ensureFsFiles(): Promise<void> {
    if (existsSync(PLAYGROUND_P12) && existsSync(SAMPLE_REQUEST)) {
        return
    }
    mkdirSync(CACHE_DIR, { recursive: true })
    for (const name of [PLAYGROUND_ZIP, 'CZ683555118.eet.v4.req.xml']) {
        const response = await fetch(BASE_URL + name)
        if (!response.ok) {
            throw new Error(`Download of ${BASE_URL}${name} failed with HTTP ${response.status}; check the address on eet.gov.cz`)
        }
        writeFileSync(join(CACHE_DIR, name), Buffer.from(await response.arrayBuffer()))
    }
    unzip(readFileSync(join(CACHE_DIR, PLAYGROUND_ZIP)), CACHE_DIR)
}


// Extracts the files of a ZIP archive (stored or deflated) by its central directory.
function unzip(zip: Buffer, target: string): void {
    const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
    let entry = zip.readUInt32LE(end + 16)
    for (let index = 0; index < zip.readUInt16LE(end + 10); index++) {
        const method = zip.readUInt16LE(entry + 10)
        const compressedSize = zip.readUInt32LE(entry + 20)
        const nameLength = zip.readUInt16LE(entry + 28)
        const name = zip.toString('utf8', entry + 46, entry + 46 + nameLength)
        const local = zip.readUInt32LE(entry + 42)
        const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
        const data = zip.subarray(start, start + compressedSize)
        if (!name.endsWith('/')) {
            writeFileSync(join(target, name.split('/').pop()!), method === 8 ? inflateRawSync(data) : data)
        }
        entry += 46 + nameLength + zip.readUInt16LE(entry + 30) + zip.readUInt16LE(entry + 32)
    }
}
