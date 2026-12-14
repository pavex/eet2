import { setTimeout as sleep } from 'node:timers/promises'
import { CashRegisterCertificate } from './CashRegisterCertificate'
import { createJwt } from './CertificateAuthority/Jwt'
import { EET2Error, TEMPORARY_ERROR } from './EET2Error'
import type { CertificateAuthorityOptions } from './interfaces/CertificateAuthorityOptions'
import type { IssuedCertificate } from './interfaces/IssuedCertificate'
import type { RenewalStatus } from './interfaces/RenewalStatus'
import { CaEnvironment } from './types/CaEnvironment'
import { RenewalState } from './types/RenewalState'


const DEFAULT_TIMEOUT_MS = 10_000
// The longest time limit a Node timer keeps; a longer one fires after 1 ms.
const MAX_TIMEOUT_MS = 2_147_483_647
const DEFAULT_MAX_WAIT_MS = 60_000
// How long to wait before asking again when CA EET does not say.
const DEFAULT_POLL_SECONDS = 2
// Strict base64: Buffer.from() would skip wrong characters and decode the rest.
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/


// The CA EET API caeetapi_jwt.yml. A renewal is a request at CA EET that goes INPROCESS → ISSUED → DELIVERING
// → FINISHED. The new certificate can be downloaded until the download is
// acknowledged: store it first, then call ackDownload(). FS recommends
// renewing two or three weeks before the end of validity; the certificate
// being renewed must still be valid, it signs the requests.
/** Renewal of a cash register certificate through the CA EET API. */
export class CertificateAuthority {

    /** API address. */
    readonly url: string
    private timeoutMs: number


    constructor(private certificate: CashRegisterCertificate, options: Readonly<CertificateAuthorityOptions> = {}) {
        this.url = (options.url ?? CaEnvironment.Test).replace(/\/+$/, '')
        this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
        // a wrong setting would fail every request as if CA EET were down
        if (!URL.canParse(this.url) || !['http:', 'https:'].includes(new URL(this.url).protocol)) {
            throw new EET2Error(`CA EET url '${this.url}' is not an http(s) address; use CaEnvironment.Production, Test or Trial`)
        }
        if (!Number.isInteger(this.timeoutMs) || this.timeoutMs < 1 || this.timeoutMs > MAX_TIMEOUT_MS) {
            throw new EET2Error(`CA EET timeoutMs ${this.timeoutMs} must be a whole number of milliseconds from 1 to ${MAX_TIMEOUT_MS} (default ${DEFAULT_TIMEOUT_MS})`)
        }
    }


    /**
     * Goes through the whole renewal: continues an unfinished request or files a new one, waits until it is issued
     * and downloads it. Acknowledge the download with ackDownload() once the new certificate is stored.
     * A retryable `EET2Error` means the request is not issued yet; call again later.
     */
    async renew(maxWaitMs: number = DEFAULT_MAX_WAIT_MS): Promise<IssuedCertificate> {
        const unfinished = await this.getNotFinished()
        const requestId = unfinished[0] ?? await this.requestRenew()
        const deadline = Date.now() + maxWaitMs
        while (true) {
            const status = await this.getStatus(requestId)
            switch (status.state) {
                case RenewalState.Issued:
                case RenewalState.Delivering:
                    return this.claimDownload(requestId)
                case RenewalState.Rejected:
                    throw new EET2Error(`CA EET rejected the certificate request ${requestId}: ${status.rejectedReason ?? 'no reason given'}`)
                case RenewalState.Finished:
                    throw new EET2Error(`Certificate request ${requestId} is finished, its certificate was downloaded before`)
            }
            const waitMs = Math.max(1, status.pollAfterSeconds ?? DEFAULT_POLL_SECONDS) * 1_000
            if (Date.now() + waitMs > deadline) {
                throw new EET2Error(`Certificate request ${requestId} is not issued yet; call renew() again later`, TEMPORARY_ERROR)
            }
            await sleep(waitMs)
        }
    }


    /** Files a request for the next certificate and returns its id. */
    async requestRenew(): Promise<string> {
        return requiredString(await this.request('POST', '/request/renew'), 'reqId')
    }


    /** State of a request. */
    async getStatus(requestId: string): Promise<RenewalStatus> {
        const data = await this.request('GET', `/request/${encodeURIComponent(requestId)}/status`)
        const state = requiredString(data, 'state')
        if (!Object.values<string>(RenewalState).includes(state)) {
            throw new EET2Error(`CA EET returned an unknown request state '${state}'`, TEMPORARY_ERROR)
        }
        return {
            requestId,
            state: state as RenewalState,
            pollAfterSeconds: typeof data.pollAfterSeconds === 'number' ? data.pollAfterSeconds : undefined,
            rejectedReason: typeof data.rejectedReason === 'string' ? data.rejectedReason : undefined
        }
    }


    /**
     * Downloads the issued certificate; possible in the states ISSUED and DELIVERING. The PKCS#12 is checked to open
     * with its password, to be issued to the same EIČ and to stay valid at least as long as the current certificate, as
     * after ackDownload() it cannot be downloaded again.
     */
    async claimDownload(requestId: string): Promise<IssuedCertificate> {
        const data = await this.request('POST', `/request/${encodeURIComponent(requestId)}/claim-download`)
        const encoded = typeof data.pkcs12 === 'string' ? data.pkcs12.replace(/\s/g, '') : ''
        if (encoded.length % 4 !== 0 || !BASE64.test(encoded)) {
            throw new EET2Error(`CA EET returned no PKCS#12 in base64 for request ${requestId}; download it again`, TEMPORARY_ERROR)
        }
        const pkcs12 = Buffer.from(encoded, 'base64')
        const password = requiredString(data, 'password')
        let issued: CashRegisterCertificate
        try {
            issued = CashRegisterCertificate.fromP12(pkcs12, password)
        }
        catch (error) {
            throw new EET2Error(`CA EET returned a PKCS#12 for request ${requestId} that cannot be read (${(error as Error).message}); `
                + 'download it again and do not acknowledge it', TEMPORARY_ERROR)
        }
        if (issued.eic !== this.certificate.eic) {
            throw new EET2Error(`CA EET returned a certificate for request ${requestId} issued to ${issued.eic}, not ${this.certificate.eic}; `
                + 'do not acknowledge it and ask CA EET', TEMPORARY_ERROR)
        }
        if (issued.expiresAt < this.certificate.expiresAt || issued.expiresAt <= new Date()) {
            throw new EET2Error(`CA EET returned a certificate for request ${requestId} valid only until ${issued.expiresAt.toISOString()}, `
                + `not past the current one (${this.certificate.expiresAt.toISOString()}); do not acknowledge it and ask CA EET`, TEMPORARY_ERROR)
        }
        return {
            requestId,
            pkcs12,
            password,
            certificate: isRecord(data.certificate) ? data.certificate : {}
        }
    }


    /** Acknowledges the download; afterwards the certificate cannot be downloaded again. */
    async ackDownload(requestId: string): Promise<void> {
        await this.request('POST', `/request/${encodeURIComponent(requestId)}/ack-download`)
    }


    /** Ids of unfinished requests (INPROCESS, ISSUED, DELIVERING) for the EIČ of the certificate. */
    async getNotFinished(): Promise<string[]> {
        const data = (await this.request('GET', '/request/not-finished')).data
        return Array.isArray(data) ? data.filter(id => typeof id === 'string') : []
    }


    // One request authorised by a fresh JWT; HTTP 429 and 5xx are retryable errors.
    private async request(method: string, path: string): Promise<Record<string, unknown>> {
        let status: number
        let text: string
        try {
            const response = await fetch(this.url + path, {
                method,
                headers: {
                    'Authorization': `Bearer ${createJwt(this.certificate)}`,
                    'Accept': 'application/json',
                    'Content-Type': 'application/json'
                },
                body: method === 'POST' ? '{}' : undefined,
                signal: AbortSignal.timeout(this.timeoutMs)
            })
            status = response.status
            text = await response.text()
        }
        catch (error) {
            throw new EET2Error(`Connection to CA EET at ${this.url} failed (${(error as Error).message}); try again later`, TEMPORARY_ERROR)
        }

        const data = parseJson(text)
        if (status >= 400) {
            const message = isRecord(data) ? [data.message, data.additionalInfo].filter(part => typeof part === 'string').join(' ') : ''
            const retryable = status === 429 || status >= 500
            throw new EET2Error(`CA EET returned HTTP ${status}${message ? `: ${message}` : ''}`, retryable ? TEMPORARY_ERROR : status)
        }
        if (!isRecord(data)) {
            throw new EET2Error(`CA EET returned an answer that is not a JSON object (HTTP ${status})`, TEMPORARY_ERROR)
        }
        return data
    }
}


// The text as JSON; an empty text is an empty object, a wrong one undefined.
function parseJson(text: string): unknown {
    if (text === '') {
        return {}
    }
    try {
        return JSON.parse(text)
    }
    catch {
        return undefined
    }
}


// The value is a plain JSON object.
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}


// A string field CA EET must send; its absence is a broken answer.
function requiredString(data: Record<string, unknown>, key: string): string {
    const value = data[key]
    if (typeof value !== 'string' || value === '') {
        throw new EET2Error(`CA EET answer has no ${key}`, TEMPORARY_ERROR)
    }
    return value
}
