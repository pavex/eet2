import assert from 'node:assert/strict'
import { createHash, verify } from 'node:crypto'
import { before, test } from 'node:test'
import { CashRegisterCertificate } from '../../../src/lib/eet/CashRegisterCertificate'
import { createJwt } from '../../../src/lib/eet/CertificateAuthority/Jwt'
import { PLAYGROUND_P12, PLAYGROUND_PASSWORD, ensureFsFiles } from '../../support/FsFiles'


// The JWT that authorises requests to CA EET, checked offline with the playground certificate.

let certificate: CashRegisterCertificate


before(async () => {
    await ensureFsFiles()
    certificate = CashRegisterCertificate.fromP12File(PLAYGROUND_P12, PLAYGROUND_PASSWORD)
})


test('the JWT names the certificate by its SHA-256, has an empty payload and is signed by it', () => {
    const [header, payload, signature] = createJwt(certificate).split('.')
    assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url').toString()), {
        'alg': 'RS256',
        'typ': 'JWT',
        'x5t#S256': createHash('sha256').update(certificate.certificate.raw).digest('base64url')
    })
    assert.equal(Buffer.from(payload, 'base64url').toString(), '{}')
    assert.doesNotMatch(`${header}${payload}${signature}`, /[=+/]/)
    assert.ok(verify('sha256', Buffer.from(`${header}.${payload}`), certificate.certificate.publicKey, Buffer.from(signature, 'base64url')))
})
