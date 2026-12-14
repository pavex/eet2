import assert from 'node:assert/strict'
import { X509Certificate, createHash, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { before, test } from 'node:test'
import { DOMParser, type Element } from '@xmldom/xmldom'
import { CashRegisterCertificate } from '../../../src/lib/eet/CashRegisterCertificate'
import { canonicalize } from '../../../src/lib/eet/EET2Client/Canonical'
import { NS_DS, NS_EET, NS_SOAP, NS_WSSE, buildSignedMessage, formatAmount, formatDate } from '../../../src/lib/eet/EET2Client/SaleMessage'
import { EET2Error, INVALID_INPUT } from '../../../src/lib/eet/EET2Error'
import type { Sale } from '../../../src/lib/eet/interfaces/Sale'
import { PLAYGROUND_EIC, PLAYGROUND_P12, PLAYGROUND_PASSWORD, SAMPLE_REQUEST, ensureFsFiles } from '../../support/FsFiles'


// The signed SOAP message of a sale, offline: canonicalization against the
// sample request signed by FS, our own message read back and its digest and
// signature checked, formats of amounts and dates, validation of the sale.
// There is no schema check (XSD) here; the Playground test in
// eet2-client.test.ts covers what EET accepts.

const SALE: Sale = {
    eic: PLAYGROUND_EIC,
    registrationUnitId: 101,
    registerId: 'P1',
    receiptNumber: 'R/1',
    soldAt: new Date('2027-01-09T03:25:28Z'),
    total: '3264.5'
}
let certificate: CashRegisterCertificate


// The first element of the given name in the document.
function first(xml: string, namespace: string, name: string): Element {
    const element = new DOMParser().parseFromString(xml, 'text/xml').getElementsByTagNameNS(namespace, name)[0]
    assert.ok(element, `${name} is missing`)
    return element
}


// Our message for a sale, with a fixed header.
function message(sale: Sale = SALE): string {
    return buildSignedMessage(sale, certificate, {
        messageId: 'b3a09b52-7c87-4014-a496-4c7a53cf9125',
        sentAt: new Date('2027-01-09T03:25:30Z'),
        firstAttempt: true,
        verifyOnly: false
    })
}


before(async () => {
    await ensureFsFiles()
    certificate = CashRegisterCertificate.fromP12File(PLAYGROUND_P12, PLAYGROUND_PASSWORD)
})


test('the canonical body of the FS sample request hashes to its own digest', () => {
    const sample = readFileSync(SAMPLE_REQUEST, 'utf8')
    const digest = createHash('sha256').update(canonicalize(first(sample, NS_SOAP, 'Body'), ['v4'])).digest('base64')
    assert.equal(digest, first(sample, NS_DS, 'DigestValue').textContent)
})


test('the canonical signed info of the FS sample request carries its signature', () => {
    const sample = readFileSync(SAMPLE_REQUEST, 'utf8')
    const token = first(sample, NS_WSSE, 'BinarySecurityToken')
    const sampleCertificate = new X509Certificate(Buffer.from(token.textContent!, 'base64'))
    const signedInfo = canonicalize(first(sample, NS_DS, 'SignedInfo'), ['soapenv', 'v4'])
    assert.ok(verify('sha256', Buffer.from(signedInfo), sampleCertificate.publicKey, Buffer.from(first(sample, NS_DS, 'SignatureValue').textContent!, 'base64')))
})


test('our message read back has a matching digest and a signature of the cash register certificate', () => {
    const xml = message()
    const digest = createHash('sha256').update(canonicalize(first(xml, NS_SOAP, 'Body'), ['v4'])).digest('base64')
    assert.equal(digest, first(xml, NS_DS, 'DigestValue').textContent)
    const signedInfo = canonicalize(first(xml, NS_DS, 'SignedInfo'), ['soapenv', 'v4'])
    const signature = Buffer.from(first(xml, NS_DS, 'SignatureValue').textContent!, 'base64')
    assert.ok(verify('sha256', Buffer.from(signedInfo), certificate.certificate.publicKey, signature))
    assert.ok(xml.length < 12 * 1_024, 'EET takes messages up to 12 kB')
})


test('the sale goes out as attributes of Data and the header as attributes of Hlavicka', () => {
    const xml = message({ ...SALE, delegatedByMoreTaxpayers: false, drawn: 25 })
    const data = first(xml, NS_EET, 'Data')
    assert.equal(data.getAttribute('eic_popl'), PLAYGROUND_EIC)
    assert.equal(data.getAttribute('id_jednotky'), '101')
    assert.equal(data.getAttribute('porad_cis'), 'R/1')
    assert.equal(data.getAttribute('dat_trzby'), '2027-01-09T04:25:28+01:00')
    assert.equal(data.getAttribute('celk_trzba'), '3264.50')
    assert.equal(data.getAttribute('povereni_vice_popl'), 'false')
    assert.equal(data.getAttribute('cerp_zuct'), '25.00')
    assert.equal(data.hasAttribute('urceno_cerp_zuct'), false)
    const header = first(xml, NS_EET, 'Hlavicka')
    assert.equal(header.getAttribute('uuid_zpravy'), 'b3a09b52-7c87-4014-a496-4c7a53cf9125')
    assert.equal(header.getAttribute('prvni_zaslani'), 'true')
    assert.equal(header.hasAttribute('overeni'), false)
})


test('amounts have exactly two decimals and stay below a hundred million', () => {
    const cases: [number | string, string][] = [
        ['20.45', '20.45'],
        ['0', '0.00'],
        ['-0.001', '0.00'],
        ['0.2', '0.20'],
        ['-100', '-100.00'],
        ['99999999.99', '99999999.99'],
        [1.005, '1.01'],
        [1550, '1550.00']
    ]
    for (const [input, output] of cases) {
        assert.equal(formatAmount(input), output, `formatAmount(${input})`)
    }
    assert.throws(() => formatAmount('100000000'), EET2Error)
    assert.throws(() => formatAmount('12,50'), EET2Error)
    assert.throws(() => formatAmount(Number.NaN), EET2Error)
})


test('dates are written in Prague time with the offset of winter or summer time', () => {
    assert.equal(formatDate(new Date('2027-01-09T03:25:28Z')), '2027-01-09T04:25:28+01:00')
    assert.equal(formatDate(new Date('2027-07-01T22:30:00.900Z')), '2027-07-02T00:30:00+02:00')
    assert.equal(formatDate('2027-01-09T04:25:28+01:00'), '2027-01-09T04:25:28+01:00')
    assert.throws(() => formatDate('2027-01-09 04:25:28'), EET2Error)
})


test('a date string must name a moment that exists', () => {
    assert.equal(formatDate('2028-02-29T23:59:59Z'), '2028-02-29T23:59:59Z')
    assert.equal(formatDate('2027-12-31T00:00:00-14:00'), '2027-12-31T00:00:00-14:00')
    for (const date of ['2027-02-29T10:00:00+01:00', '2027-04-31T10:00:00+01:00', '2027-01-09T24:00:00+01:00',
        '2027-01-09T10:60:00+01:00', '2027-01-09T10:00:60+01:00', '2027-13-01T10:00:00+01:00', '2027-01-09T10:00:00+15:00',
        '2027-01-09T10:00:00+01:60']) {
        assert.throws(() => formatDate(date), EET2Error, date)
    }
})


test('a sale with a missing or malformed field is refused before sending, not retryable', () => {
    const missing = { ...SALE, receiptNumber: '' }
    const malformed = { ...SALE, eic: 'CZ12' }
    for (const sale of [missing, malformed]) {
        assert.throws(() => message(sale), (error: unknown) => {
            return error instanceof EET2Error && error.code === INVALID_INPUT && !error.retryable
        })
    }
})


test('null in a field of a sale read from JSON counts as a missing field', () => {
    const fromJson = { ...SALE, delegatingEic: null, delegatedByMoreTaxpayers: null, drawn: null } as unknown as Sale
    const data = first(message(fromJson), NS_EET, 'Data')
    assert.equal(data.hasAttribute('eic_poverujiciho'), false)
    assert.equal(data.hasAttribute('povereni_vice_popl'), false)
    assert.equal(data.hasAttribute('cerp_zuct'), false)
    assert.throws(() => message({ ...SALE, receiptNumber: null } as unknown as Sale), (error: unknown) => {
        return error instanceof EET2Error && error.code === INVALID_INPUT && /no receiptNumber/.test(error.message)
    })
})
