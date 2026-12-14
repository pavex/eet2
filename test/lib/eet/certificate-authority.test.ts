import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { before, test } from 'node:test'
import { CashRegisterCertificate } from '../../../src/lib/eet/CashRegisterCertificate'
import { CertificateAuthority } from '../../../src/lib/eet/CertificateAuthority'
import { EET2Error, INVALID_INPUT, TEMPORARY_ERROR } from '../../../src/lib/eet/EET2Error'
import { RenewalState } from '../../../src/lib/eet/types/RenewalState'
import { type FakeServer, type ReceivedRequest, startFakeServer } from '../../support/FakeServer'
import { CACHE_DIR, PLAYGROUND_P12, PLAYGROUND_PASSWORD, ensureFsFiles } from '../../support/FsFiles'


// The renewal flow of CertificateAuthority against a local fake CA EET that
// answers as caeetapi_jwt.yml describes; no request goes to the real CA EET.

let certificate: CashRegisterCertificate


// A fake CA EET whose request goes through the given states, one per status query;
// it hands out the playground .p12 unless the download is given.
async function fakeAuthority(states: string[], unfinished: string[] = [], download?: Record<string, unknown>): Promise<FakeServer> {
    let query = 0
    const pkcs12 = readFileSync(PLAYGROUND_P12).toString('base64')
    return startFakeServer((request: ReceivedRequest, response) => {
        const route = `${request.method} ${request.url}`
        const answers: Record<string, unknown> = {
            'GET /api/request/not-finished': { data: unfinished },
            'POST /api/request/renew': { reqId: 'r-1' },
            'POST /api/request/r-1/claim-download': download ?? { pkcs12, password: PLAYGROUND_PASSWORD, certificate: { eic: 'CZ00000019' } },
            'POST /api/request/r-1/ack-download': {}
        }
        if (route === 'GET /api/request/r-1/status') {
            answers[route] = { reqId: 'r-1', state: states[Math.min(query++, states.length - 1)], pollAfterSeconds: 0 }
        }
        response.setHeader('Content-Type', 'application/json')
        if (!(route in answers)) {
            response.statusCode = 404
            response.end(JSON.stringify({ message: 'Not found', additionalInfo: route }))
            return
        }
        response.end(JSON.stringify(answers[route]))
    })
}


before(async () => {
    await ensureFsFiles()
    certificate = CashRegisterCertificate.fromP12File(PLAYGROUND_P12, PLAYGROUND_PASSWORD)
})


test('renew files a request, waits until it is issued and downloads the certificate', async () => {
    const server = await fakeAuthority([RenewalState.InProcess, RenewalState.Issued])
    try {
        const authority = new CertificateAuthority(certificate, { url: `${server.url}/api/` })
        const issued = await authority.renew()
        assert.deepEqual(issued, { requestId: 'r-1', pkcs12: readFileSync(PLAYGROUND_P12), password: PLAYGROUND_PASSWORD, certificate: { eic: 'CZ00000019' } })
        await authority.ackDownload(issued.requestId)
        assert.deepEqual(server.received.map(request => `${request.method} ${request.url}`), [
            'GET /api/request/not-finished',
            'POST /api/request/renew',
            'GET /api/request/r-1/status',
            'GET /api/request/r-1/status',
            'POST /api/request/r-1/claim-download',
            'POST /api/request/r-1/ack-download'
        ])
        assert.ok(server.received.every(request => /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(request.headers.authorization ?? '')))
    }
    finally {
        await server.close()
    }
})


test('renew continues an unfinished request instead of filing a new one', async () => {
    const server = await fakeAuthority([RenewalState.Delivering], ['r-1'])
    try {
        await new CertificateAuthority(certificate, { url: `${server.url}/api` }).renew()
        assert.equal(server.received.some(request => request.url.endsWith('/renew')), false)
    }
    finally {
        await server.close()
    }
})


test('a request not issued in time is retryable, a rejected one and an HTTP error are not', async () => {
    const waiting = await fakeAuthority([RenewalState.InProcess])
    const rejected = await fakeAuthority([RenewalState.Rejected])
    try {
        await assert.rejects(new CertificateAuthority(certificate, { url: `${waiting.url}/api` }).renew(0), (error: unknown) => {
            return error instanceof EET2Error && error.code === TEMPORARY_ERROR
        })
        await assert.rejects(new CertificateAuthority(certificate, { url: `${rejected.url}/api` }).renew(), (error: unknown) => {
            return error instanceof EET2Error && !error.retryable && /rejected/.test(error.message)
        })
        await assert.rejects(new CertificateAuthority(certificate, { url: `${waiting.url}/api` }).getStatus('other'), (error: unknown) => {
            return error instanceof EET2Error && error.code === 404 && /Not found/.test(error.message)
        })
    }
    finally {
        await waiting.close()
        await rejected.close()
    }
})


test('a downloaded certificate that is not base64, does not open with its password or is for another EIČ is retryable', async () => {
    const pkcs12 = readFileSync(PLAYGROUND_P12).toString('base64')
    const otherEic = readFileSync(join(CACHE_DIR, 'CA_EET-Playground-CZ683555118.p12')).toString('base64')
    for (const download of [
        { pkcs12: `${pkcs12}!`, password: PLAYGROUND_PASSWORD },
        { pkcs12, password: 'wrong' },
        { pkcs12: Buffer.from('p12').toString('base64'), password: PLAYGROUND_PASSWORD },
        { pkcs12: otherEic, password: PLAYGROUND_PASSWORD }
    ]) {
        const server = await fakeAuthority([RenewalState.Issued], [], download)
        try {
            await assert.rejects(new CertificateAuthority(certificate, { url: `${server.url}/api` }).renew(), (error: unknown) => {
                return error instanceof EET2Error && error.code === TEMPORARY_ERROR && /do not acknowledge|download it again/.test(error.message)
            })
            assert.equal(server.received.some(request => request.url.endsWith('/ack-download')), false)
        }
        finally {
            await server.close()
        }
    }
})


test('a wrong url or timeout is an input error when the authority is made', () => {
    for (const options of [{ url: 'ca.caeet.gov.cz/api' }, { timeoutMs: 0 }, { timeoutMs: 1500.5 }, { timeoutMs: 2 ** 31 }]) {
        assert.throws(() => new CertificateAuthority(certificate, options), (error: unknown) => {
            return error instanceof EET2Error && error.code === INVALID_INPUT
        })
    }
})
