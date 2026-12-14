import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { before, test } from 'node:test'
import { CashRegisterCertificate } from '../../../src/lib/eet/CashRegisterCertificate'
import { EET2Error } from '../../../src/lib/eet/EET2Error'
import { PLAYGROUND_EIC, PLAYGROUND_P12, PLAYGROUND_PASSWORD, ensureFsFiles } from '../../support/FsFiles'


// Reading cash register certificates from the playground .p12 of FS, whose
// certificates are encrypted with RC2-40 and which also holds two CA certificates.

before(async () => {
    await ensureFsFiles()
})


test('a .p12 from CA EET gives the taxpayer certificate that matches its key', () => {
    const certificate = CashRegisterCertificate.fromP12File(PLAYGROUND_P12, PLAYGROUND_PASSWORD)
    assert.equal(certificate.eic, PLAYGROUND_EIC)
    assert.ok(certificate.certificate.checkPrivateKey(certificate.privateKey))
    assert.ok(certificate.expiresAt.getTime() > Date.parse('2027-01-01'))
    assert.match(certificate.pem, /^-----BEGIN CERTIFICATE-----/)
})


test('the same certificate can come from file content or from PEM', () => {
    const fromFile = CashRegisterCertificate.fromP12File(PLAYGROUND_P12, PLAYGROUND_PASSWORD)
    const fromContent = CashRegisterCertificate.fromP12(readFileSync(PLAYGROUND_P12), PLAYGROUND_PASSWORD)
    const keyPem = fromFile.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    const fromPem = CashRegisterCertificate.fromPem(keyPem, fromFile.pem)
    assert.equal(fromContent.base64, fromFile.base64)
    assert.equal(fromPem.base64, fromFile.base64)
})


test('a wrong password or a missing file is an error that says so', () => {
    assert.throws(() => CashRegisterCertificate.fromP12File(PLAYGROUND_P12, 'wrong'), (error: unknown) => {
        return error instanceof EET2Error && /wrong password/.test(error.message) && !error.retryable
    })
    assert.throws(() => CashRegisterCertificate.fromP12File('missing.p12', PLAYGROUND_PASSWORD), /Cannot read the certificate file missing\.p12/)
})


test('a certificate is valid from its start to its end', () => {
    const certificate = CashRegisterCertificate.fromP12File(PLAYGROUND_P12, PLAYGROUND_PASSWORD)
    const start = new Date(certificate.certificate.validFrom)
    assert.equal(certificate.isValidAt(start), true)
    assert.equal(certificate.isValidAt(certificate.expiresAt), true)
    assert.equal(certificate.isValidAt(new Date(start.getTime() - 1_000)), false)
    assert.equal(certificate.isValidAt(new Date(certificate.expiresAt.getTime() + 1_000)), false)
})
