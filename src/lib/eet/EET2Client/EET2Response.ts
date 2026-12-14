import { X509Certificate, createHash, timingSafeEqual, verify } from 'node:crypto'
import { DOMParser, type Document, type Element } from '@xmldom/xmldom'
import { EET2Error, SIGNATURE_INVALID, TEMPORARY_ERROR } from '../EET2Error'
import { subjectField } from '../X509Subject'
import type { SendResult } from '../interfaces/SendResult'
import { canonicalize } from './Canonical'
import { ICA_CHAIN_PEM } from './IcaChain'
import { NS_DS, NS_EET, NS_SOAP, NS_WSSE, NS_WSU } from './SaleMessage'


// organizationIdentifier of Generální finanční ředitelství in the certificate that signs confirmations.
const GFR_ID = 'NTRCZ-72080043'
const ICA_CHAIN = ICA_CHAIN_PEM.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g)!
    .map(pem => new X509Certificate(pem))
// Formats of the interface description (3.4.2.3, 3.5.2.3): POK is a UUID v4 and a two-digit hex device id, the error code up to three digits.
const POK = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}-[0-9a-fA-F]{2}$/
const ERROR_CODE = /^-?\d{1,3}$/
// Device id of a POK from a test environment ("Fiktivní Fiktivní"); it is no valid POK.
const TEST_POK_SUFFIX = '-ff'


// What the response is answering: the sent message and how it was sent.
interface ResponseContext {
    status: number
    messageId: string
    transactionId?: string
    verifyOnly: boolean
    // The message went to the production service, so a test answer cannot be its result.
    production: boolean
}


// EET answers with Odpoved holding either Potvrzeni (with POK) or Chyba, and
// any number of Varovani. Code 0 in Chyba is no error: it is the answer to a
// message in verification mode. Only the Odpoved in the Body of the envelope
// counts, the Body that verifyResponseSignature() checks; anything elsewhere,
// e.g. in the Header, is ignored, so it cannot stand in for the signed answer.
// A confirmation must name the sent message in Hlavicka/@uuid_zpravy, or it
// may be an earlier answer sent again.
/** The result of a sale from EET's answer, or the error it reports. */
export function parseResponse(body: string, context: Readonly<ResponseContext>): SendResult {
    const document = parse(body)
    const answer = document && only(envelopeBody(document), NS_EET, 'Odpoved')
    if (!answer) {
        throw new EET2Error(`EET sent an answer without Odpoved in the SOAP Body (HTTP ${context.status}); send the sale again later`, TEMPORARY_ERROR)
    }
    const answeredId = only(answer, NS_EET, 'Hlavicka')?.getAttribute('uuid_zpravy') ?? undefined
    if (answeredId !== undefined && answeredId !== context.messageId) {
        throw untrusted(`it answers message ${answeredId}, not ${context.messageId}`)
    }
    const warnings: Record<number, string> = {}
    for (const warning of children(answer, NS_EET, 'Varovani')) {
        warnings[Number(warning.getAttribute('kod_varov'))] = warning.textContent?.trim() ?? ''
    }
    const error = only(answer, NS_EET, 'Chyba')
    if (error) {
        const kod = error.getAttribute('kod') ?? ''
        if (!ERROR_CODE.test(kod)) {
            throw new EET2Error(`EET sent an error without a valid code ('${kod}', HTTP ${context.status}); send the sale again later`, TEMPORARY_ERROR)
        }
        const code = Number(kod)
        if (code === 0 && context.verifyOnly) {
            return { test: isTest(error, context), messageId: context.messageId, warnings, transactionId: context.transactionId }
        }
        const transaction = context.transactionId ? ` (transaction ${context.transactionId})` : ''
        throw new EET2Error(`EET refused the sale: ${error.textContent?.trim()}${transaction}`, code)
    }
    const confirmation = only(answer, NS_EET, 'Potvrzeni')
    if (!confirmation) {
        throw new EET2Error(`EET answer has neither a confirmation nor an error (HTTP ${context.status}); send the sale again later`, TEMPORARY_ERROR)
    }
    const confirmationCode = confirmation.getAttribute('pok') ?? ''
    if (!POK.test(confirmationCode)) {
        throw new EET2Error(`EET confirmation has no valid POK ('${confirmationCode}', HTTP ${context.status}); send the sale again later`, TEMPORARY_ERROR)
    }
    if (answeredId === undefined) {
        throw untrusted('it does not name the message it answers')
    }
    const test = isTest(confirmation, context)
    if (context.production && confirmationCode.toLowerCase().endsWith(TEST_POK_SUFFIX)) {
        throw untrusted(`its POK ends with ${TEST_POK_SUFFIX} as in a test environment, but the sale went to production`)
    }
    return { confirmationCode, test, messageId: context.messageId, warnings, transactionId: context.transactionId }
}


/** Checks that GFŘ signed the answer: digest of its Body, the signature, and a GFŘ certificate issued by I.CA. */
export function verifyResponseSignature(body: string, now: Date = new Date()): void {
    const document = parse(body)
    if (!document) {
        throw invalid('the answer is not XML')
    }
    const bodyElement = envelopeBody(document)
    const security = only(only(document.documentElement ?? undefined, NS_SOAP, 'Header'), NS_WSSE, 'Security')
    const token = only(security, NS_WSSE, 'BinarySecurityToken')
    const signature = only(security, NS_DS, 'Signature')
    const signedInfo = only(signature, NS_DS, 'SignedInfo')
    const reference = only(signedInfo, NS_DS, 'Reference')
    const digestValue = only(reference, NS_DS, 'DigestValue')
    const signatureValue = only(signature, NS_DS, 'SignatureValue')
    if (!bodyElement || !signedInfo || !reference || !digestValue || !token || !signatureValue) {
        throw invalid('the signature is missing')
    }
    if (reference.getAttribute('URI') !== `#${bodyElement.getAttributeNS(NS_WSU, 'Id')}`) {
        throw invalid('the signature does not refer to the body of the answer')
    }
    const digest = createHash('sha256').update(canonicalize(bodyElement)).digest()
    const expected = Buffer.from(digestValue.textContent?.trim() ?? '', 'base64')
    if (digest.length !== expected.length || !timingSafeEqual(digest, expected)) {
        throw invalid('the digest of the body does not match')
    }
    let certificate: X509Certificate
    try {
        certificate = new X509Certificate(Buffer.from(token.textContent?.replace(/\s/g, '') ?? '', 'base64'))
    }
    catch {
        throw invalid('the certificate cannot be read')
    }
    if (subjectField(certificate.subject, 'organizationIdentifier') !== GFR_ID) {
        throw invalid('the certificate does not belong to GFŘ')
    }
    if (!issuedByIca(certificate, now)) {
        throw invalid('the certificate is not issued by I.CA or is not valid')
    }
    const signatureBytes = Buffer.from(signatureValue.textContent?.trim() ?? '', 'base64')
    if (!verify('sha256', Buffer.from(canonicalize(signedInfo)), certificate.publicKey, signatureBytes)) {
        throw invalid('the signature does not match')
    }
}


// The XML document, or undefined when the text is not XML.
function parse(text: string): Document | undefined {
    if (text.trim() === '') {
        return undefined
    }
    try {
        return new DOMParser({ onError: () => { } }).parseFromString(text, 'text/xml')
    }
    catch {
        return undefined
    }
}


// The Body of the SOAP envelope: the one Body child of the root Envelope, never one nested deeper.
function envelopeBody(document: Document): Element | undefined {
    const envelope = document.documentElement ?? undefined
    if (envelope?.namespaceURI !== NS_SOAP || envelope.localName !== 'Envelope') {
        return undefined
    }
    return only(envelope, NS_SOAP, 'Body')
}


// Child elements, not deeper descendants, by namespace and local name.
function children(parent: Element, namespace: string, name: string): Element[] {
    return Array.from(parent.childNodes)
        .filter((node): node is Element => node.nodeType === node.ELEMENT_NODE)
        .filter(element => element.namespaceURI === namespace && element.localName === name)
}


// The only child element of the name; undefined when there is none, more than one, or no parent.
function only(parent: Element | undefined, namespace: string, name: string): Element | undefined {
    const found = parent ? children(parent, namespace, name) : []
    return found.length === 1 ? found[0] : undefined
}


// The answer's test flag; a test answer to a message sent to production is refused.
function isTest(element: Element, context: Readonly<ResponseContext>): boolean {
    // xs:boolean: `true` or `1`
    const test = ['true', '1'].includes(element.getAttribute('test') ?? '')
    if (test && context.production) {
        throw untrusted('it comes from a test environment, but the sale went to production')
    }
    return test
}


// The certificate leads through ICA_CHAIN to its self-signed root, every link valid at `now`.
function issuedByIca(certificate: X509Certificate, now: Date): boolean {
    let current = certificate
    for (let depth = 0; depth <= ICA_CHAIN.length; depth++) {
        if (!validAt(current, now)) {
            return false
        }
        const issuer = ICA_CHAIN.find(candidate => current.checkIssued(candidate) && current.verify(candidate.publicKey))
        if (!issuer) {
            return false
        }
        if (issuer === current) {
            return true
        }
        current = issuer
    }
    return false
}


// The certificate is valid at the given moment.
function validAt(certificate: X509Certificate, now: Date): boolean {
    return new Date(certificate.validFrom) <= now && now <= new Date(certificate.validTo)
}


// An error of a confirmation whose signature cannot be trusted; retryable, as the POK cannot be used.
function invalid(reason: string): EET2Error {
    return new EET2Error(`EET answer has an invalid signature: ${reason}; send the sale again`, SIGNATURE_INVALID)
}


// An error of an answer that is not the result of the sent message; retryable, as the POK cannot be used.
function untrusted(reason: string): EET2Error {
    return new EET2Error(`EET answer cannot be used: ${reason}; send the sale again`, SIGNATURE_INVALID)
}
