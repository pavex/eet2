import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { parseResponse, verifyResponseSignature } from '../../../src/lib/eet/EET2Client/EET2Response'
import { EET2Error, SIGNATURE_INVALID, TEMPORARY_ERROR } from '../../../src/lib/eet/EET2Error'
import { RESPONSE_OK } from '../../support/FsFiles'


// EET's answers, offline: the samples of the interface specification for
// parsing, and a real Playground confirmation signed by GFŘ for the
// signature check, at a fixed moment within its certificate's validity.

const NS = 'xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:tns="http://fs.gov.cz/eet/schema/v4"'
const CONTEXT = { status: 200, messageId: 'm-1', transactionId: 'tx-1', verifyOnly: false, production: false }
// A moment when the GFŘ certificate of the fixture is valid (2026-06-08 to 2027-06-08).
const FIXTURE_TIME = new Date('2026-12-01T00:00:00Z')
// uuid_zpravy that the fixture answers.
const FIXTURE_MESSAGE_ID = 'b3a09b52-7c87-4014-a496-7fe261250984'


// The answer to message m-1, wrapped in Odpoved in the SOAP Body.
function answer(content: string, header: string = '<tns:Hlavicka uuid_zpravy="m-1"/>'): string {
    return `<s:Envelope ${NS}><s:Body><tns:Odpoved>${header}${content}</tns:Odpoved></s:Body></s:Envelope>`
}


// The error that the call throws.
function caught(call: () => unknown): EET2Error {
    try {
        call()
    }
    catch (error) {
        assert.ok(error instanceof EET2Error)
        return error
    }
    assert.fail('no error was thrown')
}


test('a confirmation gives its POK, test flag and warnings', () => {
    const result = parseResponse(answer('<tns:Potvrzeni pok="987a6be5-6af5-44f3-b4fc-987654321000-ff" test="true"/>'
        + '<tns:Varovani kod_varov="1">EIC nesedi</tns:Varovani>'), CONTEXT)
    assert.deepEqual(result, {
        confirmationCode: '987a6be5-6af5-44f3-b4fc-987654321000-ff',
        test: true,
        messageId: 'm-1',
        warnings: { 1: 'EIC nesedi' },
        transactionId: 'tx-1'
    })
})


test('code 0 is success in verification mode and has no POK', () => {
    const result = parseResponse(answer('<tns:Chyba kod="0" test="true">Datova zprava evidovana v overovacim modu</tns:Chyba>'),
        { ...CONTEXT, verifyOnly: true })
    assert.equal(result.confirmationCode, undefined)
    assert.equal(result.test, true)
})


test('an error of EET keeps its code; -1 and 8 are retryable, data errors are not', () => {
    assert.equal(caught(() => parseResponse(answer('<tns:Chyba kod="-1">Docasna chyba</tns:Chyba>'), CONTEXT)).retryable, true)
    assert.equal(caught(() => parseResponse(answer('<tns:Chyba kod="8">Zkuste pozdeji</tns:Chyba>'), CONTEXT)).retryable, true)
    const error = caught(() => parseResponse(answer('<tns:Chyba kod="4">Neplatny podpis SOAP zpravy</tns:Chyba>'), CONTEXT))
    assert.equal(error.code, 4)
    assert.equal(error.retryable, false)
    assert.match(error.message, /Neplatny podpis SOAP zpravy \(transaction tx-1\)/)
})


test('an answer that is not XML or has no result is a temporary error', () => {
    assert.equal(caught(() => parseResponse('', CONTEXT)).code, TEMPORARY_ERROR)
    assert.equal(caught(() => parseResponse('<html>502 Bad Gateway', CONTEXT)).code, TEMPORARY_ERROR)
    assert.equal(caught(() => parseResponse(answer(''), CONTEXT)).code, TEMPORARY_ERROR)
})


test('a confirmation for another message, without the message id or without POK is refused', () => {
    const confirmation = '<tns:Potvrzeni pok="987a6be5-6af5-44f3-b4fc-987654321000-ff" test="true"/>'
    const other = caught(() => parseResponse(answer(confirmation, '<tns:Hlavicka uuid_zpravy="m-0"/>'), CONTEXT))
    assert.equal(other.code, SIGNATURE_INVALID)
    assert.match(other.message, /answers message m-0, not m-1/)
    assert.equal(caught(() => parseResponse(answer(confirmation, '<tns:Hlavicka/>'), CONTEXT)).code, SIGNATURE_INVALID)
    assert.equal(caught(() => parseResponse(answer('<tns:Potvrzeni test="true"/>'), CONTEXT)).code, TEMPORARY_ERROR)
})


test('a test answer to a sale sent to production is refused: test true or 1, or a POK ending with -ff', () => {
    const production = { ...CONTEXT, production: true }
    for (const confirmation of [
        '<tns:Potvrzeni pok="987a6be5-6af5-44f3-b4fc-987654321000-02" test="true"/>',
        '<tns:Potvrzeni pok="987a6be5-6af5-44f3-b4fc-987654321000-02" test="1"/>',
        '<tns:Potvrzeni pok="987a6be5-6af5-44f3-b4fc-987654321000-FF"/>'
    ]) {
        const error = caught(() => parseResponse(answer(confirmation), production))
        assert.equal(error.code, SIGNATURE_INVALID, confirmation)
        assert.equal(error.retryable, true)
    }
    assert.equal(caught(() => parseResponse(answer('<tns:Chyba kod="0" test="1">Overovaci mod</tns:Chyba>'), { ...production, verifyOnly: true })).code, SIGNATURE_INVALID)
    assert.equal(parseResponse(answer('<tns:Potvrzeni pok="987a6be5-6af5-44f3-b4fc-987654321000-02"/>'), production).test, false)
    assert.equal(parseResponse(answer('<tns:Potvrzeni pok="987a6be5-6af5-44f3-b4fc-987654321000-ff" test="1"/>'), CONTEXT).test, true)
})


test('a POK or an error code in a wrong format is a temporary error', () => {
    for (const content of [
        '<tns:Potvrzeni pok="987a6be5-6af5-44f3-b4fc-987654321000"/>',
        '<tns:Potvrzeni pok="987a6be5-6af5-14f3-b4fc-987654321000-02"/>',
        '<tns:Chyba>Docasna chyba</tns:Chyba>',
        '<tns:Chyba kod="">Docasna chyba</tns:Chyba>',
        '<tns:Chyba kod="1000">Docasna chyba</tns:Chyba>'
    ]) {
        assert.equal(caught(() => parseResponse(answer(content), { ...CONTEXT, verifyOnly: true })).code, TEMPORARY_ERROR, content)
    }
})


test('only the Odpoved in the SOAP Body counts, not one elsewhere in the envelope', () => {
    const body = readFileSync(RESPONSE_OK, 'utf8')
    const forged = `<eet:Odpoved><eet:Hlavicka uuid_zpravy="${FIXTURE_MESSAGE_ID}"/><eet:Potvrzeni pok="forged" test="true"/></eet:Odpoved>`
    const wrapped = body.replace('<soapenv:Header>', `<soapenv:Header>${forged}`)
    verifyResponseSignature(wrapped, FIXTURE_TIME)
    const result = parseResponse(wrapped, { ...CONTEXT, messageId: FIXTURE_MESSAGE_ID })
    assert.equal(result.confirmationCode, '2feb2e70-a642-4188-a6e6-986a62bc9598-ff')
    assert.equal(caught(() => parseResponse(answer('').replace('<s:Body>', '<s:Header><s:Body>').replace('</s:Body>', '</s:Body></s:Header>'), CONTEXT)).code, TEMPORARY_ERROR)
})


test('the signature of a real Playground confirmation holds', () => {
    verifyResponseSignature(readFileSync(RESPONSE_OK, 'utf8'), FIXTURE_TIME)
})


test('a confirmation with a forged POK or an expired certificate is refused as retryable', () => {
    const body = readFileSync(RESPONSE_OK, 'utf8')
    for (const call of [
        () => verifyResponseSignature(body.replace('pok="2feb', 'pok="3feb'), FIXTURE_TIME),
        () => verifyResponseSignature(body, new Date('2027-07-01T00:00:00Z')),
        () => verifyResponseSignature(body.replace(/<SignatureValue>[^<]+/, '<SignatureValue>AAAA'), FIXTURE_TIME),
        () => verifyResponseSignature('not xml', FIXTURE_TIME),
        () => verifyResponseSignature(`<x>${body.replace(/^<\?xml[^>]*>/, '')}</x>`, FIXTURE_TIME)
    ]) {
        const error = caught(call)
        assert.equal(error.code, SIGNATURE_INVALID)
        assert.equal(error.retryable, true)
    }
})
