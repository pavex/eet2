# Mapa kódu

Stav 2026-12-14. Každý soubor `src/` a `test/` jednou větou. Přidání,
přesun, přejmenování nebo smazání souboru mění tuto mapu ve stejném commitu
([SPEC-CODE-LAYOUT](specs/code-layout.md) D-01).

Tok odeslání tržby: `EET2Client.send()` → `SaleMessage.buildSignedMessage()`
(podpis přes `Canonical`) → `fetch` na EET → `EET2Response.parseResponse()` →
`EET2Response.verifyResponseSignature()` (GFŘ, řetězec `IcaChain`) → `SendResult`.

## src/

```
main.ts                         vstup dist/eet2.js: pošle testovací tržbu 1 Kč na Playground (ověřovací, ostrý a opakovaný mód)
lib/eet/
  README.md                     česky: účel, API, příklad a co balíček nedělá
  index.ts                      veřejné API balíčku
  EET2Client.ts                 klient EET, certifikát jen v konstruktoru (privátní), ostatní nastavení přes properties: podepíše, odešle, přečte a ověří odpověď
  EET2Client/
    Canonical.ts                výhradní kanonizace XML (exc-c14n) přes xml-crypto, jediný import xml-crypto
    SaleMessage.ts              podepsaná SOAP zpráva tržby, formát částek a dat, kontrola polí tržby
    EET2Response.ts             čtení odpovědi EET jen z Body obálky (POK, chyba, varování), kontrola uuid_zpravy, formátu POK a kódu chyby, testovací odpovědi (test, -ff) na produkci, ověření podpisu GFŘ
    IcaChain.ts                 důvěryhodný řetězec I.CA v PEM pro certifikát GFŘ
  CashRegisterCertificate.ts    pokladní certifikát s klíčem z .p12 (RC2-40) nebo PEM, platnost, jediný import node-forge
  CertificateAuthority.ts       obnova pokladního certifikátu přes API CA EET, stažený .p12 ověří heslem, EIČ a platností
  CertificateAuthority/
    Jwt.ts                      JWT RS256 s x5t#S256, kterým se autorizují požadavky na CA EET
  EET2Error.ts                  chyba EET, CA EET nebo dat, s kódem a příznakem retryable
  X509Subject.ts                jedna položka subjektu certifikátu (CN, organizationIdentifier)
  interfaces/
    Sale.ts                     tržba, u každého pole název atributu protokolu
    SendOptions.ts              první zaslání a ověřovací mód
    SendResult.ts               POK, příznak testu, id zprávy, varování, id transakce
    CertificateAuthorityOptions.ts  adresa a timeout CA EET
    RenewalStatus.ts            stav žádosti o obnovu
    IssuedCertificate.ts        nový .p12 s heslem od CA EET
  types/
    Amount.ts                   částka v Kč jako číslo nebo desetinný řetězec
    EET2Environment.ts          adresy EET: produkce, Playground
    CaEnvironment.ts            adresy CA EET: produkce, test, zkušební
    RenewalState.ts             stavy žádosti o obnovu certifikátu
```

## test/

```
structure.test.ts               hranice vrstev (L-11, L-15), izolace npm balíčků na jeden soubor nebo složku, jen povolené npm balíčky (I-07)
live.env                        zapíná živé testy proti Playgroundu (npm run test:live)
support/
  register.mjs                  spouští testy přímo z .ts (L-02)
  typescript-hooks.mjs          importy bez přípony a překlad .ts přes esbuild
  FsFiles.ts                    stažení a rozbalení veřejných testovacích souborů FS do test/.cache
  FakeServer.ts                 lokální HTTP server na volném portu místo EET a CA EET
  fixtures/response-ok.xml      skutečné potvrzení z Playgroundu podepsané GFŘ
lib/eet/
  sale-message.test.ts          kanonizace proti vzoru FS, digest a podpis naší zprávy, částky, data a jejich existence, kontrola polí, null jako chybějící pole
  eet2-response.test.ts         čtení odpovědí, cizí uuid, POK a kód ve špatném tvaru, test=true/1 a -ff na produkci, POK mimo Body, ověření podpisu, podvržené a prošlé
  cash-register-certificate.test.ts  načtení playground .p12, PEM, špatné heslo, platnost
  jwt.test.ts                   hlavička, prázdný payload a podpis JWT pro CA EET
  eet2-client.test.ts           výchozí properties, privátní certifikát, chybná url a timeout, neplatný certifikát, send() proti falešnému EET, výpadky sítě; s EET_LIVE=1 proti Playgroundu
  certificate-authority.test.ts obnova certifikátu proti falešné CA EET, poškozený, nečitelný nebo cizí .p12, chybná url a timeout
```

Mimo `src/` a `test/`: `scripts/restyle.mjs` (typografie, `npm run style`),
`esbuild.config.mjs` (bundle `dist/eet2.js`), `docs/specs/code-layout.md`,
`README.md` (česky, stránka repozitáře na GitHubu), `.gitattributes` (LF, fixture beze změn).
