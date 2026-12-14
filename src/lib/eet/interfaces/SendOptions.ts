/** How a sale is sent. */
export interface SendOptions {
    /** `false` when the same sale is sent again after a retryable error; default `true`. */
    firstAttempt?: boolean
    /** Verification mode: EET checks the message but registers nothing and returns no code; default `false`. */
    verifyOnly?: boolean
}
