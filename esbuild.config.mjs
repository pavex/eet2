import { build } from 'esbuild'


// Everything imported is bundled, the npm packages too, so dist/eet2.js needs
// nothing but Node.js. node-forge is CommonJS and calls require() for Node
// built-ins, which an ES module bundle does not have: the banner gives it one.
// The tests run from the TypeScript sources directly (test/support/register.mjs).
await build({
    entryPoints: ['src/main.ts'],
    outfile: 'dist/eet2.js',
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    sourcemap: true,
    logLevel: 'warning',
    banner: { js: "import { createRequire } from 'node:module'\nconst require = createRequire(import.meta.url)" }
})

console.log('Built dist/eet2.js')
