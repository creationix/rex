# Contributing to Rex

## Repo Layout

```
crates/              — Rust compiler, LSP, interpreter, WASM, node bindings
packages/rex         — @creationix/rex on npm: the compiler as WebAssembly
packages/vscode-rex  — VS Code extension: syntax highlighting, LSP client
packages/rex-ts      — TypeScript tagged template utilities for Rex
examples/            — example programs (fibonacci, primes, gradebook, etc.)
```

## Prerequisites

- [Rust](https://rustup.rs) for the compiler
- [Bun](https://bun.sh) for the VS Code extension and TypeScript packages

## Common Commands

### Rust compiler

```sh
cargo build                              # build all crates
cargo test -p rex-core                   # run compiler tests
cargo install --path crates/rex-cli      # install rex CLI
```

### Spec tests

The golden spec lives in `docs/spec-by-example.md`. To watch for changes and re-run automatically:

```sh
cargo test -p rex-core --test spec --no-run   # build the test binary (once)
watchexec -w docs/spec-by-example.md --clear -- ./target/debug/deps/spec-*
```

### Rex CLI

```sh
rex compile --expr "when x do y end"     # compile to bytecode
rex check examples/case-studies/gradebook.rex  # type-check a file
rex run examples/fibonacci.rex                 # run a program
rex lsp                                  # start language server
```

### VS Code extension (`packages/vscode-rex`)

```sh
bun test                # run extension tests
bun run check           # check its types
bun run build           # build extension
bun run reinstall       # install extension locally
```

## Architecture

The compiler pipeline lives in `crates/rex-core`:

1. **Lexer** (`lexer.rs`) — tokenizes Rex source
2. **Parser** (`parser.rs`) — builds a concrete syntax tree (rowan)
3. **Lower** (`lower.rs`) — lowers CST to bytecode value tree
4. **Encode** (`bytecode.rs`) — serializes to compact REXC bytecode
5. **Typecheck** (`typecheck.rs`) — type inference and checking from `.rexd` schemas
6. **Decompile** (`decompile.rs`) — pretty-prints bytecode back to Rex source
7. **Interpret** (`interpret.rs`) — executes REXC bytecode

## Change Checklist

| What changed | What to run |
|---|---|
| Rust compiler (parser, lowerer, typechecker) | `cargo test -p rex-core` |
| npm package | `npm test` in `packages/rex` |
| VS Code grammar or extension | `bun test` and `bun run build` in `packages/vscode-rex` |
| After installing new rex binary | `cargo install --path crates/rex-cli` |

## Publishing

### VS Code extension and npm package

They share a version. Set it in `packages/vscode-rex/package.json` and `packages/rex/package.json`, commit, then push a tag
that matches it:

```sh
git tag v0.11.0
git push origin v0.11.0
```

`.github/workflows/release.yml` tests both, makes a GitHub release with the files, and publishes the extension to the
Marketplace and Open VSX and the package to npm by trusted publishing, with no token. Running the workflow by hand on a
branch does the same, and makes the tag itself. If an upload failed, publish that release again with
`gh workflow run release.yml -f version=0.11.0`.

The npm package has the WebAssembly in `site/rex/`: after a compiler change, run `crates/rex-wasm/build-site.sh` before a
release.
