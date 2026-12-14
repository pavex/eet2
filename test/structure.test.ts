import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, posix, relative, resolve } from 'node:path'
import { test } from 'node:test'


// Guards the layout of SPEC-CODE-LAYOUT where a wrong import would break it
// silently: lib/ knows nothing of the application (L-11, L-15), isolated
// platform I/O has one place (L-15), npm packages are only those allowed in
// ISOLATED and CONFINED (I-07), the build makes only dist/ (L-02). Reads the files, runs
// nothing. Lives in <repo>/test/; edit the constants below for the project.

const ROOT = resolve(import.meta.dirname, '..')
const SRC = join(ROOT, 'src')
// Each isolated module and the only files that may import it: the npm packages
// allowed in the project (SPEC-CODE-LAYOUT I-07) stay behind one file each.
const ISOLATED: Record<string, string[]> = {
    'node-forge': ['lib/eet/CashRegisterCertificate.ts'],
    'xml-crypto': ['lib/eet/EET2Client/Canonical.ts']
}
// Each confined npm package and the only folder whose files may import it.
const CONFINED: Record<string, string> = {
    '@xmldom/xmldom': 'lib/eet/EET2Client/'
}


test('lib/ knows nothing of the application: it imports only from lib/', () => {
    const wrong = imports()
        .filter(({ file }) => file.startsWith('lib/'))
        .flatMap(({ file, targets }) => targets.filter(target => !target.startsWith('lib/')).map(target => `${file} -> ${target}`))
    assert.deepEqual(wrong, [])
})


test('isolated platform modules are imported only in their own places', () => {
    for (const [module, allowed] of Object.entries(ISOLATED)) {
        const files = sources().filter(file => readFileSync(join(SRC, file), 'utf8').includes(`from '${module}'`))
        assert.deepEqual(files.map(toPosix).sort(), [...allowed].sort(), module)
    }
})


test('confined npm packages are imported only in their own folders', () => {
    for (const [module, folder] of Object.entries(CONFINED)) {
        const wrong = packages().filter(({ file, names }) => names.includes(module) && !file.startsWith(folder))
        assert.deepEqual(wrong.map(({ file }) => file), [], module)
    }
})


test('src/ imports no npm package except those allowed above', () => {
    const allowed = [...Object.keys(ISOLATED), ...Object.keys(CONFINED)]
    const wrong = packages().flatMap(({ file, names }) => names.filter(name => !allowed.includes(name)).map(name => `${file} -> ${name}`))
    assert.deepEqual(wrong, [])
})


test('tests run from test/ directly, the build makes only dist/', () => {
    const build = readFileSync(join(ROOT, 'esbuild.config.mjs'), 'utf8')
    assert.doesNotMatch(build, /dist-test|\.test\.|'test\//)
    assert.match(build, /outfile: 'dist\//)
})


// Every TypeScript source file, as a path relative to src/.
function sources(): string[] {
    return (readdirSync(SRC, { recursive: true }) as string[]).filter(file => file.endsWith('.ts') && !file.endsWith('.d.ts'))
}


// Every source file with the files it imports, as paths relative to src/.
function imports(): { file: string, targets: string[] }[] {
    return sources().map(file => {
        const text = readFileSync(join(SRC, file), 'utf8')
        const targets = [...text.matchAll(/from '(\.{1,2}\/[^']+)'/g)]
            .map(match => toPosix(relative(SRC, resolve(SRC, dirname(file), match[1]))))
        return { file: toPosix(file), targets }
    })
}


// Every source file with the npm packages it imports: neither relative nor `node:*`.
function packages(): { file: string, names: string[] }[] {
    return sources().map(file => {
        const text = readFileSync(join(SRC, file), 'utf8')
        const names = [...text.matchAll(/(?:from|import)\s+'([^'.][^']*)'/g)]
            .map(match => match[1])
            .filter(name => !name.startsWith('node:'))
        return { file: toPosix(file), names }
    })
}


// The path with forward slashes, as the constants above write it.
function toPosix(path: string): string {
    return path.split(/[\\/]/).join(posix.sep)
}
