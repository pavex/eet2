/** A renewed cash register certificate as CA EET hands it over. */
export interface IssuedCertificate {
    /** Id of the request; acknowledge the download with it once the certificate is stored. */
    requestId: string
    /** The PKCS#12 file. */
    pkcs12: Buffer
    /** Its password. */
    password: string
    /** Description of the certificate as CA EET returns it. */
    certificate: Record<string, unknown>
}
