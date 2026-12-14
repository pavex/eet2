import type { Element } from '@xmldom/xmldom'
import { ExclusiveCanonicalization } from 'xml-crypto'


// Exclusive XML canonicalization (exc-c14n, https://www.w3.org/TR/xml-exc-c14n/)
// as WS-Security in EET uses it: the canonical form of an element is what gets
// hashed and signed. Prefixes in the InclusiveNamespaces list are rendered
// even when the element does not use them, with the namespace declared on its
// ancestors. xml-crypto writes those declarations into the element it gets,
// so it gets a copy and the document stays as it is.
/** The exclusive canonical form of an element, with the given inclusive namespace prefixes. */
export function canonicalize(element: Element, inclusivePrefixes: readonly string[] = []): string {
    // xml-crypto is typed with the DOM of the browser, xmldom implements the same interface
    const copy = element.cloneNode(true) as unknown as globalThis.Element
    return new ExclusiveCanonicalization().process(copy, {
        inclusiveNamespacesPrefixList: [...inclusivePrefixes],
        ancestorNamespaces: ancestorNamespaces(element)
    })
}


// Namespaces declared on the element's ancestors, the nearest declaration of a prefix first.
function ancestorNamespaces(element: Element): { prefix: string, namespaceURI: string }[] {
    const found = new Map<string, string>()
    for (let node = element.parentNode; node && node.nodeType === node.ELEMENT_NODE; node = node.parentNode) {
        for (const attribute of Array.from((node as Element).attributes)) {
            const prefix = attribute.prefix === 'xmlns' ? attribute.localName ?? undefined : attribute.name === 'xmlns' ? '' : undefined
            if (prefix !== undefined && !found.has(prefix)) {
                found.set(prefix, attribute.value)
            }
        }
    }
    return [...found].map(([prefix, namespaceURI]) => ({ prefix, namespaceURI }))
}
