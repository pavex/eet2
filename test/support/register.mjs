// Lets node --test run the TypeScript tests and sources directly, without
// a test build (L-02): the test:run script passes it as --import. The hooks
// themselves are in typescript-hooks.mjs. Lives in <repo>/test/support/.
//
//   node --import ./test/support/register.mjs --test "test/**/*.test.ts"

import { register } from 'node:module'


register('./typescript-hooks.mjs', import.meta.url)
