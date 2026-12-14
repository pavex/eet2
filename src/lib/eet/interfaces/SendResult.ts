/** What EET answered to a sale. */
export interface SendResult {
    /** POK, the confirmation code; missing in verification mode. */
    confirmationCode?: string
    /** The answer came from a test environment. */
    test: boolean
    /** `uuid_zpravy` of the sent message. */
    messageId: string
    /** Warnings by their code (`kod_varov`). */
    warnings: Record<number, string>
    /** `X-Global-Transaction-Id` of the response, for support requests. */
    transactionId?: string
}
