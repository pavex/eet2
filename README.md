# eet2

Klient EET 2.0 (evidence tržeb od 1. 1. 2027, rozhraní v4) v TypeScriptu pro
Node 22. Je to lehká varianta bez SOAP knihovny a bez WSDL: zprávu SOAP skládá,
podepisuje (WS-Security) a čte přímo, ověří podpis potvrzení od GFŘ a vrátí
POK. Umí také načíst pokladní certifikát z `.p12` a obnovit ho přes API CA EET.

- API, příklad a co knihovna nedělá: [src/lib/eet/README.md](src/lib/eet/README.md)
- Popis všech souborů: [docs/code-map.md](docs/code-map.md)

## Použití

```
npm install
npm test            # build a offline testy; veřejné testovací soubory FS se stáhnou do test/.cache
npm run test:live   # navíc proti státnímu Playgroundu
npm run style       # typografie kódu
```

Ruční zkouška proti Playgroundu (testovací certifikát z `npm test`, heslo `aaaa1111`):

```
node dist/eet2.js test/.cache/CA_EET-Playground-CZ00000019.p12 aaaa1111
```

Knihovna je v `src/lib/eet/` a nezávisí na zbytku projektu; `src/main.ts` je
jen ověřovací CLI.
