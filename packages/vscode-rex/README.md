# Rex for Visual Studio Code

Language support for [Rex](https://github.com/creationix/rex), a small language that compiles to compact, printable bytecode.

- **Rex** (`.rex`) and domain files (`.rexd`): highlighting, errors and warnings from the type checker, hovers, completion,
  go to definition, rename and formatting.
- **Bytecode**: highlighting for REXC (`.rexc`, `.rext`), as the compiler writes it, and for RX data (`.rx`), as either
  `rex encode` or [`@creationix/rx`](https://www.npmjs.com/package/@creationix/rx) writes it.
- **Embedded code**: `rex`, `rexd`, `rexc`, `rext` and `rx` blocks in Markdown, and `` rex`…` `` templates in JavaScript and
  TypeScript.
- **Rex: Run Current File**, also the play button above a `.rex` file.

## The rex command

Highlighting works by itself. Everything else comes from the `rex` command, which has the language server in it. With
[Rust](https://rustup.rs) installed:

```sh
cargo install --git https://github.com/creationix/rex rex-cli
```

The extension looks for it at `rex.path`, then in a build in the workspace (`target/release` or `target/debug`), then in
`~/.cargo/bin`, then in your shell's `PATH`. After installing it, run **Rex: Restart Language Server**.

## Domains

A `.rexd` file declares what a host gives its programs. Each `.rex` file is checked against the nearest one in its folder or
a folder above, so a workspace can hold several projects. Edits to an open `.rexd` show in the files that use it as you type.
Set `rex.domainFile` to use one file for everything.

Rex, REXC and RX are still changing, so use a `rex` command and an extension of about the same age.
