// X509Certificate.subject of node:crypto writes one `NAME=value` per line,
// with commas and other special characters escaped by a backslash.
/** One field of an X.509 subject, such as `CN` or `organizationIdentifier`; undefined when it is missing. */
export function subjectField(subject: string, name: string): string | undefined {
    const line = subject.split('\n').find(line => line.startsWith(`${name}=`))
    return line?.slice(name.length + 1).replace(/\\(.)/g, '$1')
}
