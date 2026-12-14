import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { before, mock, test } from 'node:test'
import { CashRegisterCertificate } from '../../../src/lib/eet/CashRegisterCertificate'
import { EET2Client } from '../../../src/lib/eet/EET2Client'
import { EET2Error, INVALID_INPUT, TEMPORARY_ERROR } from '../../../src/lib/eet/EET2Error'
import type { Sale } from '../../../src/lib/eet/interfaces/Sale'
import { EET2Environment } from '../../../src/lib/eet/types/EET2Environment'
import { startFakeServer } from '../../support/FakeServer'
import { PLAYGROUND_EIC, PLAYGROUND_P12, PLAYGROUND_PASSWORD, RESPONSE_OK, ensureFsFiles } from '../../support/FsFiles'


// EET2Client.send() end to end. Offline against a local fake EET (a real
// socket on a free port); live against the state Playground only with
// EET_LIVE=1 (npm run test:live).

const LIVE = process.env.EET_LIVE === '1'
let certificate: CashRegisterCertificate


// A sale with a receipt number not used before.
function newSale(): Sale {
    return { eic: PLAYGROUND_EIC, registrationUnitId: 101, registerId: 'POKL-1', receiptNumber: `TEST-${Date.now()}`, soldAt: new Date(), total: 249.9 }
}


// A client with the playground certificate and the given properties set.
function newClient(settings: Partial<Pick<EET2Client, 'url' | 'timeoutMs' | 'verifyResponses'>>): EET2Client {
    return Object.assign(new EET2Client(certificate), settings)
}


before(async () => {
    await ensureFsFiles()
    certificate = CashRegisterCertificate.fromP12File(PLAYGROUND_P12, PLAYGROUND_PASSWORD)
})


test('a sale is posted as signed SOAP and the confirmation comes back with the transaction id', async () => {
    const server = await startFakeServer((request, response) => {
        // the fixture answers another message; it is made to answer this one (the signature then no longer holds)
        const messageId = /uuid_zpravy="([^"]+)"/.exec(request.body)?.[1] ?? ''
        response.setHeader('X-Global-Transaction-Id', 'tx-42')
        response.end(readFileSync(RESPONSE_OK, 'utf8').replace(/uuid_zpravy="[^"]+"/, `uuid_zpravy="${messageId}"`))
    })
    try {
        const client = newClient({ url: server.url, verifyResponses: false })
        const result = await client.send(newSale(), { firstAttempt: false })
        assert.equal(result.confirmationCode, '2feb2e70-a642-4188-a6e6-986a62bc9598-ff')
        assert.equal(result.transactionId, 'tx-42')
        const [request] = server.received
        assert.equal(request.headers.soapaction, '"http://fs.gov.cz/eet/OdeslaniTrzby"')
        assert.match(request.body, /prvni_zaslani="false"/)
        assert.match(request.body, new RegExp(`uuid_zpravy="${result.messageId}"`))
    }
    finally {
        await server.close()
    }
})


test('no connection or no answer in time is a retryable error', async () => {
    const server = await startFakeServer(() => {
    })
    try {
        for (const url of [server.url, 'http://127.0.0.1:1']) {
            const client = newClient({ url, timeoutMs: 300 })
            await assert.rejects(client.send(newSale()), (error: unknown) => {
                return error instanceof EET2Error && error.code === TEMPORARY_ERROR && error.retryable
            })
        }
    }
    finally {
        await server.close()
    }
})


test('a new client goes to the Playground within 5 s and verifies the confirmation; its certificate stays private', () => {
    const client = new EET2Client(certificate)
    // @ts-expect-error the certificate is given only to the constructor
    assert.equal(client.certificate, certificate)
    assert.equal(client.url, EET2Environment.Playground)
    assert.equal(client.timeoutMs, 5_000)
    assert.equal(client.verifyResponses, true)
})


test('a wrong url or timeout is an input error, not a retryable one, and nothing is sent', async () => {
    for (const settings of [
        { url: 'pg.trzbyeet.gov.cz/eet' },
        { url: 'ftp://example.com' },
        { timeoutMs: 0 },
        { timeoutMs: Number.NaN },
        { timeoutMs: 1500.5 },
        { timeoutMs: 2 ** 31 }
    ]) {
        await assert.rejects(newClient(settings).send(newSale()), (error: unknown) => {
            return error instanceof EET2Error && error.code === INVALID_INPUT && !error.retryable
        })
    }
})


test('a certificate that is not valid now sends nothing and the sale stays to be sent again', async () => {
    const server = await startFakeServer((_request, response) => {
        response.end()
    })
    try {
        const expired = CashRegisterCertificate.fromP12File(PLAYGROUND_P12, PLAYGROUND_PASSWORD)
        mock.method(expired, 'isValidAt', () => false)
        const client = new EET2Client(expired)
        client.url = server.url
        await assert.rejects(client.send(newSale()), (error: unknown) => {
            return error instanceof EET2Error && error.code === TEMPORARY_ERROR && /renewed certificate/.test(error.message)
        })
        assert.equal(server.received.length, 0)
    }
    finally {
        await server.close()
    }
})


test('the Playground accepts a sale in verification mode, for real and sent again', { skip: !LIVE && 'set EET_LIVE=1' }, async () => {
    const client = newClient({ url: EET2Environment.Playground, timeoutMs: 10_000 })
    const sale = newSale()
    const check = await client.send(sale, { verifyOnly: true })
    assert.equal(check.confirmationCode, undefined)
    assert.equal(check.test, true)
    const result = await client.send(sale)
    assert.match(result.confirmationCode ?? '', /-ff$/)
    const repeated = await client.send(sale, { firstAttempt: false })
    assert.ok(repeated.confirmationCode)
})
