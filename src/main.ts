import { CashRegisterCertificate, EET2Client, EET2Environment, EET2Error } from './lib/eet'


const USAGE = 'Usage: node dist/eet2.js <certificate.p12> <password> [--production]'


// A command-line check of the EET client: sends one test sale of 1 CZK, first
// in verification mode, then for real, then again as a repeated sending, and
// prints the confirmation codes. The Playground by default; the playground
// certificates are in CAEET_Playground_2026_v1.zip on eet.gov.cz (password aaaa1111).
// --production registers a real sale and needs a real certificate.
/** Entry of dist/eet2.js. */
async function main(args: string[]): Promise<void> {
    const [path, password] = args.filter(arg => !arg.startsWith('--'))
    if (!path || password === undefined) {
        console.error(USAGE)
        process.exitCode = 2
        return
    }
    const production = args.includes('--production')
    const certificate = CashRegisterCertificate.fromP12File(path, password)
    const client = new EET2Client(certificate)
    client.url = production ? EET2Environment.Production : EET2Environment.Playground
    console.log(`EIČ ${certificate.eic}, certificate valid until ${certificate.expiresAt.toISOString()}, ${client.url}`)

    const sale = {
        eic: certificate.eic ?? '',
        registrationUnitId: 101,
        registerId: 'POKL-1',
        receiptNumber: `TEST-${Date.now()}`,
        soldAt: new Date(),
        total: 1
    }
    const check = await client.send(sale, { verifyOnly: true })
    console.log(`verification mode: OK, test ${check.test}, warnings ${JSON.stringify(check.warnings)}`)
    const result = await client.send(sale)
    console.log(`sale: POK ${result.confirmationCode}, test ${result.test}, transaction ${result.transactionId}`)
    const repeated = await client.send(sale, { firstAttempt: false })
    console.log(`repeated sending: POK ${repeated.confirmationCode}`)
}


main(process.argv.slice(2)).catch(error => {
    const code = error instanceof EET2Error ? ` (code ${error.code}${error.retryable ? ', retryable' : ''})` : ''
    console.error(`${(error as Error).message}${code}`)
    process.exitCode = 1
})
