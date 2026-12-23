# @creationix/rex

The [Rex](https://github.com/creationix/rex) compiler, type checker and interpreter, as WebAssembly for Node, Bun and browsers.

```sh
npm install @creationix/rex
```

```js
import { check, compile, run } from "@creationix/rex";

compile("x = 1 + 2 x * 10");   // REXC bytecode, as a string
run("x = 1 + 2 x * 10").value; // "30"

check("nme", { domain: "extern name: str" });
// [{ message: "undefined variable 'nme'", start: 0, end: 3, severity: "error" }]
```

- `compile(source, { domain })` returns REXC bytecode, and throws a `SyntaxError` if the source doesn't parse.
- `check(source, { domain })` returns parse errors, and with a domain, the type checker's errors and warnings.
- `run(source, { domain, gas })` returns `{ bytecode, value, gas }`, with `value` written as `rex run` prints it, or
  `{ bytecode, error }`. `gas` limits how long a program may run.
- `parse(source)` returns `{ ast, errors }`. `ast` is debugging text, not a stable format.

`domain` is the text of a `.rexd` file, which declares what the host gives a program. In a browser, the module fetches
`rex_wasm_bg.wasm` from beside it, using top-level `await`.

Rex and its bytecode are still changing: run bytecode with the version that compiled it.

## From 0.6

0.6 was an earlier compiler, written in TypeScript. This is the Rust one, with a new API, and it has no `rex` or `rx`
command. For the command, with the language server, REPL and formatter:
`cargo install --git https://github.com/creationix/rex rex-cli`. For RX data in JavaScript, use
[`@creationix/rx`](https://www.npmjs.com/package/@creationix/rx).
