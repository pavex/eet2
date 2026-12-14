import { randomUUID } from 'node:crypto'
import type { CashRegisterCertificate } from './CashRegisterCertificate'
import { parseResponse, verifyResponseSignature } from './EET2Client/EET2Response'
import { buildSignedMessage } from './EET2Client/SaleMessage'
import { EET2Error, TEMPORARY_ERROR } from './EET2Error'
import type { Sale } from './interfaces/Sale'
import type { SendOptions } from './interfaces/SendOptions'
import type { SendResult } from './interfaces/SendResult'
import { EET2Environment } from './types/EET2Environment'


const DEFAULT_TIMEOUT_MS = 5_000
// The longest time limit a Node timer keeps; a longer one fires after 1 ms.
const MAX_TIMEOUT_MS = 2_147_483_647
// Host of the production service: an answer marked as a test is refused there, whatever the rest of `url`.
const PRODUCTION_HOST = new URL(EET2Environment.Production).hostname
const SOAP_ACTION = '"http://fs.gov.cz/eet/OdeslaniTrzby"'


// The answer of EET to one posted message.
interface PostedResponse {
    status: number
    body: string
    transactionId?: string
}


// The certificate is given to the constructor and stays for the client's life; a renewed certificate
// needs a new client. When the defaults do not fit, the caller sets `url`,
// `timeoutMs` and `verifyResponses`, which are read on every send().
// One call is one SOAP request: a sale is signed with the cash register
// certificate, sent, and the answer is read; a confirmation's signature is
// verified before its POK is returned. A sale that failed with a retryable
// error is sent again by the caller with the same data and
// `firstAttempt: false`: EET recognises it by EIČ, registration unit, cash register,
// receipt number, date and amount.
/** Client of the EET 2.0 sale registration (interface v4). */
export class EET2Client {

    /** Service address; default `EET2Environment.Playground`. */
    url: EET2Environment | string = EET2Environment.Playground
    /** Time limit of one request; default 5 000 ms. */
    timeoutMs: number = DEFAULT_TIMEOUT_MS
    /** Verify the signature of the confirmation; turn off only for debugging. Default `true`. */
    verifyResponses: boolean = true


    constructor(private certificate: CashRegisterCertificate) {
    }


    /** Registers one sale and returns its confirmation; throws `EET2Error` (see its `retryable`). */
    async send(sale: Readonly<Sale>, options: Readonly<SendOptions> = {}): Promise<SendResult> {
        this.checkSettings()
        // EET would refuse the signature for good (code 4); the sale stays to be sent again with a valid certificate
        if (!this.certificate.isValidAt()) {
            throw new EET2Error(`The cash register certificate of ${this.certificate.eic} is not valid now (until `
                + `${this.certificate.expiresAt.toISOString()}); store the sale and send it again from a client with a renewed certificate`, TEMPORARY_ERROR)
        }
        const messageId = randomUUID()
        const verifyOnly = options.verifyOnly ?? false
        const message = buildSignedMessage(sale, this.certificate, {
            messageId,
            sentAt: new Date(),
            firstAttempt: options.firstAttempt ?? true,
            verifyOnly
        })
        const { status, body, transactionId } = await this.post(message)
        const production = new URL(this.url).hostname === PRODUCTION_HOST
        const result = parseResponse(body, { status, messageId, transactionId, verifyOnly, production })
        if (result.confirmationCode !== undefined && this.verifyResponses) {
            verifyResponseSignature(body)
        }
        return result
    }


    // A wrong address or time limit fails every sale the same way: it is the
    // caller's error, not an outage to wait out by sending the sale again.
    private checkSettings(): void {
        if (!URL.canParse(this.url) || !['http:', 'https:'].includes(new URL(this.url).protocol)) {
            throw new EET2Error(`EET client url '${this.url}' is not an http(s) address; use EET2Environment.Production or EET2Environment.Playground`)
        }
        if (!Number.isInteger(this.timeoutMs) || this.timeoutMs < 1 || this.timeoutMs > MAX_TIMEOUT_MS) {
            throw new EET2Error(`EET client timeoutMs ${this.timeoutMs} must be a whole number of milliseconds from 1 to ${MAX_TIMEOUT_MS} `
                + `(default ${DEFAULT_TIMEOUT_MS})`)
        }
    }


    // Posts the message; a network failure or a timeout is a retryable error.
    private async post(message: string): Promise<PostedResponse> {
        try {
            const response = await fetch(this.url, {
                method: 'POST',
                headers: { 'Content-Type': 'text/xml; charset=utf-8', 'SOAPAction': SOAP_ACTION },
                body: message,
                signal: AbortSignal.timeout(this.timeoutMs)
            })
            return {
                status: response.status,
                body: await response.text(),
                transactionId: response.headers.get('X-Global-Transaction-Id') ?? undefined
            }
        }
        catch (error) {
            throw new EET2Error(`Connection to EET at ${this.url} failed (${(error as Error).message}); send the sale again later`, TEMPORARY_ERROR)
        }
    }
}
