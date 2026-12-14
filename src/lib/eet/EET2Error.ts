// Network failure, EET outage, an answer that cannot be read: the sale has
// to be stored and sent again with `firstAttempt: false`.
/** Code of a temporary error that did not come from EET itself. */
export const TEMPORARY_ERROR = -1
/** Code of a confirmation that cannot be trusted (its signature, the message it answers, its environment): its POK cannot be used. */
export const SIGNATURE_INVALID = -900
/** Code of a wrong input or certificate found before anything was sent. */
export const INVALID_INPUT = 0
// Codes after which the same sale is sent again; 8 is EET's own "try later".
const RETRYABLE_CODES = [TEMPORARY_ERROR, 8, SIGNATURE_INVALID]


// Codes above zero come from EET (`Chyba/@kod`) or, for CA EET, are the HTTP
// status; the negative ones and zero are set here.
/** An error of EET, of CA EET, or of the data sent to them. */
export class EET2Error extends Error {

    /** EET error code, HTTP status from CA EET, or one of the constants above. */
    readonly code: number


    constructor(message: string, code: number = INVALID_INPUT) {
        super(message)
        this.name = 'EET2Error'
        this.code = code
    }


    /** The same request may succeed later: send the sale again with `firstAttempt: false`. */
    get retryable(): boolean {
        return RETRYABLE_CODES.includes(this.code)
    }
}
