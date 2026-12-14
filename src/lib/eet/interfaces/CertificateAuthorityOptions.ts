import type { CaEnvironment } from '../types/CaEnvironment'


/** Settings of a `CertificateAuthority`. */
export interface CertificateAuthorityOptions {
    /** API address; default `CaEnvironment.Test`. */
    url?: CaEnvironment | string
    /** Time limit of one request; default 10 000 ms. */
    timeoutMs?: number
}
