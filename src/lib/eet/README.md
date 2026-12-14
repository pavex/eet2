# eet

Klient EET 2.0, evidence tržeb od 1. 1. 2027 (rozhraní v4). Podepíše tržbu
pokladním certifikátem (WS-Security, exkluzivní c14n, RSA-SHA256), odešle ji,
ověří podpis potvrzení od GFŘ (certifikát vydaný I.CA) a vrátí POK. Umí také
načíst pokladní certifikát z `.p12` od CA EET (šifrovaný RC2-40) a obnovit ho
přes API CA EET (JWT RS256).

Jde o lehkou variantu bez SOAP knihovny a bez WSDL: zprávu SOAP skládá,
podepisuje a čte přímo. Runtime balíčky: `xml-crypto` (kanonizace),
`@xmldom/xmldom` (DOM), `node-forge` (PKCS#12).

## API

- `EET2Client(certificate)` – certifikát platí po celý život klienta (po obnově nový klient); vlastnosti `url` (výchozí `EET2Environment.Playground`), `timeoutMs` (výchozí 5 000, celé milisekundy) a `verifyResponses` (výchozí `true`); `send(sale, { firstAttempt?, verifyOnly? })` vrátí `SendResult`, chyby hází jako `EET2Error`. Chybné `url` nebo `timeoutMs` je `INVALID_INPUT`, certifikát, který teď neplatí, je `TEMPORARY_ERROR` (nic se neodešle).
- `CashRegisterCertificate` – `fromP12File(path, password)`, `fromP12(content, password)`, `fromPem(key, cert)`; `eic`, `expiresAt`, `pem`, `base64`, `isValidAt(moment?)`.
- `CertificateAuthority(certificate, options?)` – chybné `url` nebo `timeoutMs` je `INVALID_INPUT`; `renew(maxWaitMs?)`, `ackDownload(requestId)` a jednotlivé kroky `requestRenew()`, `getStatus()`, `claimDownload()` (ověří, že `.p12` jde otevřít heslem, patří stejnému EIČ a neplatí kratší dobu než současný certifikát), `getNotFinished()`.
- `EET2Error` – `code` a `retryable`; kódy `TEMPORARY_ERROR` (-1), `SIGNATURE_INVALID` (-900, odpověď, které nelze věřit: podpis, jiná zpráva, testovací odpověď nebo POK s `-ff` z produkce), `INVALID_INPUT` (0), ostatní od EET nebo HTTP status CA EET.
- `formatAmount(amount)` – částka v Kč jako `'1234.50'`.
- `formatDate(date)` – pražský čas s posunem, `'2027-01-09T04:25:28+01:00'`.
- `EET2Environment` – `Production`, `Playground`.
- `CaEnvironment` – `Production`, `Test`, `Trial`.
- `RenewalState` – stavy žádosti o obnovu.
- Typy: `Sale`, `SendOptions`, `SendResult`, `CertificateAuthorityOptions`, `RenewalStatus`, `IssuedCertificate`, `Amount`.

Pole tržby (`Sale`) a jejich atributy v protokolu: `eic` → `eic_popl`,
`registrationUnitId` → `id_jednotky` (číslo evidenční jednotky, např.
prodejny, z MOJE daně / DIS+), `registerId` → `id_pokl`, `receiptNumber` →
`porad_cis`, `soldAt` → `dat_trzby`, `total` → `celk_trzba`; nepovinná
`delegatingEic`, `delegatedByMoreTaxpayers`, `forLaterDrawing`, `drawn`.
Hodnota `null` (např. z JSON) znamená, že pole chybí.

## Příklad

```ts
import { CaEnvironment, CashRegisterCertificate, CertificateAuthority, EET2Client, EET2Environment, EET2Error } from './lib/eet'

const certificate = CashRegisterCertificate.fromP12(p12, password)
const client = new EET2Client(certificate)
client.url = EET2Environment.Production
client.timeoutMs = 3_000
const sale = { eic: 'CZ00000019', registrationUnitId: 101, registerId: 'POKL-1', receiptNumber: '1542', soldAt: new Date(), total: 1550 }

try {
    const result = await client.send(sale)
    console.log(result.confirmationCode)
}
catch (error) {
    if (error instanceof EET2Error && error.retryable) {
        // tržbu uložit; později poslat stejná data s { firstAttempt: false }
    }
}

// obnova dva až tři týdny před certificate.expiresAt
const authority = new CertificateAuthority(certificate, { url: CaEnvironment.Production })
const issued = await authority.renew()
saveCertificate(issued.pkcs12, issued.password) // vlastní úložiště
await authority.ackDownload(issued.requestId)
```

## Co nedělá

- Nedrží frontu: tržbu, která skončila opakovatelnou chybou, uloží a pošle znovu volající.
- Nečísluje účtenky a tržby neukládá; `receiptNumber` a data má na starosti volající.
- Nevaliduje proti XSD; kontroluje formáty, které XSD pro jednotlivá pole předepisuje.
- Neukládá certifikáty; `renew()` vrátí nový `.p12` a jeho heslo.
