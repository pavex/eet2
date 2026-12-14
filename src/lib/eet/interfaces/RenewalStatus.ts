import type { RenewalState } from '../types/RenewalState'


/** State of one renewal request. */
export interface RenewalStatus {
    /** Id of the request at CA EET. */
    requestId: string
    /** Where the request is. */
    state: RenewalState
    /** When to ask again, if CA EET says so. */
    pollAfterSeconds?: number
    /** Why CA EET refused the request. */
    rejectedReason?: string
}
