import { type KeyObject, X509Certificate, createPrivateKey } from 'node:crypto'
import { readFileSync } from 'node:fs'
import forge from 'node-forge'
import { EET2Error } from './EET2Error'
import { subjectField } from './X509Subject'


// CA EET hands certificates out as PKCS#12 whose certificates are encrypted
// with RC2-40. OpenSSL 3, and so node:crypto, does not read that without its
// legacy provider; node-forge does, in plain JavaScript. The file holds the
// taxpayer's certificate and the CA certificates in no fixed order: the one
// that matches the private key is the taxpayer's.
/** A cash register certificate with its private key, as `EET2Client` and `CertificateAuthority` use it. */
export class CashRegisterCertificate {

    /** The private key that signs messages. */
    readonly privateKey: KeyObject
    /** The taxpayer's certificate. */
    readonly certificate: X509Certificate


    constructor(privateKey: KeyObject, certificate: X509Certificate) {
        if (!certificate.checkPrivateKey(privateKey)) {
            throw new EET2Error('The private key does not belong to the certificate; use the key and certificate from the same .p12 file')
        }
        this.privateKey = privateKey
        this.certificate = certificate
    }


    /** Reads a .p12 file from CA EET (DIS+). */
    static fromP12File(path: string, password: string): CashRegisterCertificate {
        let content: Buffer
        try {
            content = readFileSync(path)
        }
        catch {
            throw new EET2Error(`Cannot read the certificate file ${path}; check the path`)
        }
        return CashRegisterCertificate.fromP12(content, password)
    }


    /** Reads the content of a .p12 file, e.g. kept in a database. */
    static fromP12(content: Uint8Array, password: string): CashRegisterCertificate {
        let p12: forge.pkcs12.Pkcs12Pfx
        try {
            const der = forge.util.createBuffer(Buffer.from(content).toString('binary'))
            p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(der), password)
        }
        catch (error) {
            throw new EET2Error(`Cannot read the .p12 certificate: wrong password or not a PKCS#12 file (${(error as Error).message})`)
        }
        const keyBag = bags(p12, forge.pki.oids.pkcs8ShroudedKeyBag)[0] ?? bags(p12, forge.pki.oids.keyBag)[0]
        if (!keyBag?.key) {
            throw new EET2Error('The .p12 file has no private key; download the cash register certificate again')
        }
        const privateKey = createPrivateKey(forge.pki.privateKeyToPem(keyBag.key))
        const certificates = bags(p12, forge.pki.oids.certBag)
            .flatMap(bag => bag.cert ? [new X509Certificate(forge.pki.certificateToPem(bag.cert))] : [])
        const own = certificates.find(certificate => certificate.checkPrivateKey(privateKey))
        if (!own) {
            throw new EET2Error('The .p12 file has no certificate for its private key; download the cash register certificate again')
        }
        return new CashRegisterCertificate(privateKey, own)
    }


    /** Builds it from a PEM private key and a PEM certificate. */
    static fromPem(privateKeyPem: string, certificatePem: string): CashRegisterCertificate {
        return new CashRegisterCertificate(createPrivateKey(privateKeyPem), new X509Certificate(certificatePem))
    }


    /** EIČ the certificate is issued to (its CN). */
    get eic(): string | undefined {
        return subjectField(this.certificate.subject, 'CN')
    }


    /** End of validity; CA EET certificates are valid for 366 days. */
    get expiresAt(): Date {
        return new Date(this.certificate.validTo)
    }


    /** The certificate in PEM. */
    get pem(): string {
        return this.certificate.toString()
    }


    /** The certificate in DER, base64 encoded, as it goes into `BinarySecurityToken`. */
    get base64(): string {
        return this.certificate.raw.toString('base64')
    }


    /** The certificate is valid at the given moment, by default now. */
    isValidAt(moment: Date = new Date()): boolean {
        return new Date(this.certificate.validFrom) <= moment && moment <= this.expiresAt
    }
}


// Bags of one type from a PKCS#12 file.
function bags(p12: forge.pkcs12.Pkcs12Pfx, type: string): forge.pkcs12.Bag[] {
    return p12.getBags({ bagType: type })[type] ?? []
}
