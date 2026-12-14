import { createHash, sign } from 'node:crypto'
import { DOMImplementation, type Document, type Element, XMLSerializer } from '@xmldom/xmldom'
import type { CashRegisterCertificate } from '../CashRegisterCertificate'
import { EET2Error } from '../EET2Error'
import type { Sale } from '../interfaces/Sale'
import type { Amount } from '../types/Amount'
import { canonicalize } from './Canonical'


export const NS_SOAP = 'http://schemas.xmlsoap.org/soap/envelope/'
export const NS_EET = 'http://fs.gov.cz/eet/schema/v4'
export const NS_WSSE = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd'
export const NS_WSU = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd'
export const NS_DS = 'http://www.w3.org/2000/09/xmldsig#'
const NS_XMLNS = 'http://www.w3.org/2000/xmlns/'
const NS_EXC_C14N = 'http://www.w3.org/2001/10/xml-exc-c14n#'
const TOKEN_ENCODING = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary'
const TOKEN_TYPE = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-x509-token-profile-1.0#X509v3'
// Amounts must stay under a hundred million CZK (XSD CastkaType).
const MAX_AMOUNT = 100_000_000
const TIME_ZONE = 'Europe/Prague'
// Attribute of Data for each field of the sale, in the order of the XSD.
const ATTRIBUTES: Readonly<Record<keyof Sale, string>> = {
    eic: 'eic_popl',
    delegatingEic: 'eic_poverujiciho',
    delegatedByMoreTaxpayers: 'povereni_vice_popl',
    registrationUnitId: 'id_jednotky',
    registerId: 'id_pokl',
    receiptNumber: 'porad_cis',
    soldAt: 'dat_trzby',
    total: 'celk_trzba',
    forLaterDrawing: 'urceno_cerp_zuct',
    drawn: 'cerp_zuct'
}
const REQUIRED: readonly (keyof Sale)[] = ['eic', 'registrationUnitId', 'registerId', 'receiptNumber', 'soldAt', 'total']
// Formats of the XSD for the fields that are free text in TypeScript.
const PATTERNS: Partial<Record<keyof Sale, RegExp>> = {
    eic: /^CZ\d{8,10}$/,
    delegatingEic: /^CZ\d{8,10}$/,
    registrationUnitId: /^[1-9]\d{0,8}$/,
    registerId: /^[0-9a-zA-Z.,:;/#\-_ ]{1,20}$/,
    receiptNumber: /^[0-9a-zA-Z.,:;/#\-_ ]{1,25}$/
}
// Date, time and offset of `YYYY-MM-DDThh:mm:ss+hh:mm` (or `Z`), as numbers to check.
const DATE_PATTERN = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:Z|[+-](\d\d):(\d\d))$/
const PRAGUE_PARTS = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
})


// What goes into the header of one message.
interface MessageHeader {
    messageId: string
    sentAt: Date
    firstAttempt: boolean
    verifyOnly: boolean
}


// The message is the SOAP envelope of EET v4 (specification of the EET 2.0
// interface, chapter on WS-Security): the Body is hashed in its exclusive
// canonical form with the inclusive prefix `v4`, the SignedInfo is signed
// with RSA-SHA256 in its canonical form with `soapenv v4`, and the
// certificate goes along as a BinarySecurityToken. The FS sample request
// CZ683555118.eet.v4.req.xml has the same shape.
/** The signed SOAP message for one sale. */
export function buildSignedMessage(sale: Readonly<Sale>, certificate: CashRegisterCertificate, header: Readonly<MessageHeader>): string {
    const data = saleAttributes(sale)
    const document = new DOMImplementation().createDocument(NS_SOAP, 'soapenv:Envelope', null)
    const envelope = document.documentElement!
    envelope.setAttributeNS(NS_XMLNS, 'xmlns:soapenv', NS_SOAP)
    envelope.setAttributeNS(NS_XMLNS, 'xmlns:v4', NS_EET)
    const soapHeader = append(envelope, NS_SOAP, 'soapenv:Header')
    const body = append(envelope, NS_SOAP, 'soapenv:Body')
    body.setAttributeNS(NS_XMLNS, 'xmlns:wsu', NS_WSU)
    body.setAttributeNS(NS_WSU, 'wsu:Id', 'Body')

    const saleElement = append(body, NS_EET, 'v4:Trzba')
    const saleHeader = append(saleElement, NS_EET, 'v4:Hlavicka')
    saleHeader.setAttribute('uuid_zpravy', header.messageId)
    saleHeader.setAttribute('dat_odesl', formatDate(header.sentAt))
    saleHeader.setAttribute('prvni_zaslani', String(header.firstAttempt))
    if (header.verifyOnly) {
        saleHeader.setAttribute('overeni', 'true')
    }
    const saleData = append(saleElement, NS_EET, 'v4:Data')
    for (const [name, value] of data) {
        saleData.setAttribute(name, value)
    }

    const security = append(soapHeader, NS_WSSE, 'wsse:Security')
    security.setAttributeNS(NS_XMLNS, 'xmlns:wsse', NS_WSSE)
    const token = append(security, NS_WSSE, 'wsse:BinarySecurityToken', certificate.base64)
    token.setAttribute('EncodingType', TOKEN_ENCODING)
    token.setAttribute('ValueType', TOKEN_TYPE)
    token.setAttributeNS(NS_XMLNS, 'xmlns:wsu', NS_WSU)
    token.setAttributeNS(NS_WSU, 'wsu:Id', 'X509')

    const signature = append(security, NS_DS, 'ds:Signature')
    signature.setAttributeNS(NS_XMLNS, 'xmlns:ds', NS_DS)
    const signedInfo = append(signature, NS_DS, 'ds:SignedInfo')
    const method = append(signedInfo, NS_DS, 'ds:CanonicalizationMethod')
    method.setAttribute('Algorithm', NS_EXC_C14N)
    inclusiveNamespaces(method, 'soapenv v4')
    append(signedInfo, NS_DS, 'ds:SignatureMethod').setAttribute('Algorithm', 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256')
    const reference = append(signedInfo, NS_DS, 'ds:Reference')
    reference.setAttribute('URI', '#Body')
    const transform = append(append(reference, NS_DS, 'ds:Transforms'), NS_DS, 'ds:Transform')
    transform.setAttribute('Algorithm', NS_EXC_C14N)
    inclusiveNamespaces(transform, 'v4')
    append(reference, NS_DS, 'ds:DigestMethod').setAttribute('Algorithm', 'http://www.w3.org/2001/04/xmlenc#sha256')
    const digest = createHash('sha256').update(canonicalize(body, ['v4'])).digest('base64')
    append(reference, NS_DS, 'ds:DigestValue', digest)

    const signatureValue = sign('sha256', Buffer.from(canonicalize(signedInfo, ['soapenv', 'v4'])), certificate.privateKey)
    append(signature, NS_DS, 'ds:SignatureValue', signatureValue.toString('base64'))
    const tokenReference = append(append(signature, NS_DS, 'ds:KeyInfo'), NS_WSSE, 'wsse:SecurityTokenReference')
    const tokenLink = append(tokenReference, NS_WSSE, 'wsse:Reference')
    tokenLink.setAttribute('URI', '#X509')
    tokenLink.setAttribute('ValueType', TOKEN_TYPE)

    return `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(document)}`
}


/** An amount in CZK as EET wants it: exactly two decimals, `'1234.50'`, never `'-0.00'`. */
export function formatAmount(amount: Amount): string {
    const value = typeof amount === 'number' ? amount : /^\s*-?\d+(\.\d+)?\s*$/.test(amount) ? Number(amount) : NaN
    if (!Number.isFinite(value)) {
        throw new EET2Error(`Amount '${amount}' is not a number; use a number or a decimal string such as '1550.50'`)
    }
    // the factor moves values such as 1.005, stored as 1.00499…, to the half they were written as
    const cents = Math.round(Math.abs(value) * 100 * (1 + Number.EPSILON))
    if (cents >= MAX_AMOUNT * 100) {
        throw new EET2Error(`Amount ${amount} is out of range; EET takes amounts below ${MAX_AMOUNT} CZK`)
    }
    const sign = value < 0 && cents > 0 ? '-' : ''
    return `${sign}${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`
}


/** A date in Prague time with its offset, `2027-01-09T04:25:28+01:00`; a string must already have this form. */
export function formatDate(date: Date | string): string {
    if (typeof date === 'string') {
        if (!isRealDate(date)) {
            throw new EET2Error(`Date '${date}' is not a real date in the form 'YYYY-MM-DDThh:mm:ss+hh:mm'; use a Date or fix the string`)
        }
        return date
    }
    if (Number.isNaN(date.getTime())) {
        throw new EET2Error('Date is invalid; pass a valid Date')
    }
    const parts = Object.fromEntries(PRAGUE_PARTS.formatToParts(date).map(part => [part.type, part.value]))
    const local = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`
    const seconds = Math.floor(date.getTime() / 1_000) * 1_000
    const offsetMinutes = Math.round((Date.parse(`${local}Z`) - seconds) / 60_000)
    const hours = String(Math.floor(Math.abs(offsetMinutes) / 60)).padStart(2, '0')
    const minutes = String(Math.abs(offsetMinutes) % 60).padStart(2, '0')
    return `${local}${offsetMinutes < 0 ? '-' : '+'}${hours}:${minutes}`
}


// The sale's fields as attributes of Data: checked, formatted, empty ones left out (the XSD forbids empty attributes).
function saleAttributes(sale: Readonly<Sale>): [string, string][] {
    for (const field of REQUIRED) {
        if (isEmpty(sale[field])) {
            throw new EET2Error(`Sale has no ${field} (${ATTRIBUTES[field]}); it is required`)
        }
    }
    const attributes: [string, string][] = []
    for (const field of Object.keys(ATTRIBUTES) as (keyof Sale)[]) {
        const value = sale[field]
        if (isEmpty(value)) {
            continue
        }
        const text = formatField(field, value)
        const pattern = PATTERNS[field]
        if (pattern && !pattern.test(text)) {
            throw new EET2Error(`Sale ${field} (${ATTRIBUTES[field]}) '${text}' has a wrong format; it must match ${pattern}`)
        }
        attributes.push([ATTRIBUTES[field], text])
    }
    return attributes
}


// A field left out: undefined, an empty string, or null as JSON (e.g. a webhook) writes a missing value.
function isEmpty(value: unknown): value is null | undefined | '' {
    return value === undefined || value === null || value === ''
}


// The text has the form of DATE_PATTERN and names a moment that exists: no 30 February, no hour 25, an offset up to 14 hours.
function isRealDate(text: string): boolean {
    const match = DATE_PATTERN.exec(text)
    if (!match) {
        return false
    }
    const [year, month, day, hour, minute, second, offsetHours, offsetMinutes] = match.slice(1).map(part => Number(part ?? 0))
    const moment = new Date(Date.UTC(year, month - 1, day, hour, minute, second))
    return moment.getUTCFullYear() === year && moment.getUTCMonth() === month - 1 && moment.getUTCDate() === day
        && hour < 24 && minute < 60 && second < 60 && offsetHours <= 14 && offsetMinutes < 60
}


// One field of the sale as the text of its attribute.
function formatField(field: keyof Sale, value: NonNullable<Sale[keyof Sale]>): string {
    switch (field) {
        case 'soldAt':
            return formatDate(value as Date | string)
        case 'total':
        case 'forLaterDrawing':
        case 'drawn':
            return formatAmount(value as Amount)
        case 'delegatedByMoreTaxpayers':
            return value ? 'true' : 'false'
        default:
            return String(value)
    }
}


// Appends a new element, with text if given, and returns it.
function append(parent: Element, namespace: string, name: string, text?: string): Element {
    const document = parent.ownerDocument as Document
    const element = document.createElementNS(namespace, name)
    if (text !== undefined) {
        element.appendChild(document.createTextNode(text))
    }
    parent.appendChild(element)
    return element
}


// The InclusiveNamespaces child of a canonicalization method or transform.
function inclusiveNamespaces(parent: Element, prefixes: string): void {
    const element = append(parent, NS_EXC_C14N, 'ec:InclusiveNamespaces')
    element.setAttributeNS(NS_XMLNS, 'xmlns:ec', NS_EXC_C14N)
    element.setAttribute('PrefixList', prefixes)
}
