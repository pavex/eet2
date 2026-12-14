/** State of a certificate renewal request at CA EET. */
export enum RenewalState {
    /** Waiting for CA EET to issue the certificate. */
    InProcess = 'INPROCESS',
    /** Issued, ready to download. */
    Issued = 'ISSUED',
    /** Download started but not acknowledged; can be downloaded again. */
    Delivering = 'DELIVERING',
    /** Downloaded and acknowledged; it cannot be downloaded again. */
    Finished = 'FINISHED',
    /** Refused by CA EET. */
    Rejected = 'REJECTED'
}
