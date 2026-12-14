import { createHash, sign } from 'node:crypto'
import type { CashRegisterCertificate } from '../CashRegisterCertificate'


// CA EET authorises a request by a JWT signed with the certificate being
// renewed (caeetapi_jwt.yml): header RS256 with `x5t#S256`, the SHA-256 of the
// certificate in DER, which tells CA EET which certificate it is; the payload
// is empty. Parts are base64url without padding (RFC 7515), as Node writes it.
/** A JWT that authorises one request to CA EET. */
export function createJwt(certificate: CashRegisterCertificate): string {
    const header = {
        'alg': 'RS256',
        'typ': 'JWT',
        'x5t#S256': createHash('sha256').update(certificate.certificate.raw).digest('base64url')
    }
    const input = `${Buffer.from(JSON.stringify(header)).toString('base64url')}.${Buffer.from('{}').toString('base64url')}`
    return `${input}.${sign('sha256', Buffer.from(input), certificate.privateKey).toString('base64url')}`
}
