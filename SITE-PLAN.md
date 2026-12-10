# rx.run: a home for Rex and RX

A plan for turning rx.run from a single tool (the RX viewer) into the home of the whole ecosystem. It follows the pattern of
encantis.revision.site and uv-stack.revision.site, and it is served by revision.

## What the other two sites do

Both are the repository itself, served by revision with no build step:

- `index.html` at the root is a hand-written landing page with its own `<style>` block. The shared look is in `site/site.css`,
  `site/theme.js` (light and dark) and `site/highlight.js` (a small highlighter for the language).
- `_head.html` puts the icon, theme, stylesheet and service worker into every page. `_layout.html` wraps every Markdown page
  (`docs/*.md`, `learn/*.md`, `devlog/*.md`, `CHANGELOG.md`) with the header, a table of contents (`{{toc}}`) and the footer.
- `examples/index.html` fetches and highlights the real example files, so they are never copied.
- A test compiles every snippet on the site, so the site can't drift from the language.
- What has to be built is built ahead of time and committed, with a test that fails when it's stale (Encantis's game wasm).
- Deploying is `git push revision main`.

Each one has a single idea and a hero that proves it with something live:

| | Encantis | UVStack |
|---|---|---|
| Idea | "The module you would have written by hand" | "Programs that know what they're waiting for" |
| Hero | Tabs: source next to the WAT it compiles to | An animated timing diagram of a running program |
| Look | Editorial: serif headings, purple and gold | Instrument panel: monospace, a grid, one colour per event source |
| Proof | Byte counts, a case study (Monkey Fist) | A codec playground, benchmark readouts |

Rex should get its own idea, hero and look, built the same way.

## What there is to present

| Piece | Where it lives | Status |
|---|---|---|
| Rex, the language | `rex/crates/rex-core`, `docs/language.md`, `docs/spec-by-example.md` | Active, Rust |
| `.rexd` domains and the type checker | `docs/rex-types.md` | Active |
| REXC, the bytecode | `docs/rexc-bytecode.md` | Active |
| RX, the data format and store | `creationix/rx` (`@creationix/rx` 0.10.0, 383 stars), `rex/docs/rx-format.md` | Two diverged specs: see the first open question |
| `rex` CLI: run, compile, check, inspect, decompile, REPL, LSP, MCP | `crates/rex-cli` | Active; installed only with `cargo install` |
| `rx` CLI: show, convert, inspect, stats | `creationix/rx` | Published on npm |
| The RX viewer | `packages/web-viewer` (Svelte, Vite, Tailwind), on Vercel at rx.run | Live |
| VS Code extension | `packages/vscode-rex` 0.9.0 (it also hosts the viewer as a webview) | Published |
| Hosts | `rex-node` (NAPI), `rex-luajit` (FFI), `rex-wasm` (wasm-bindgen: check, compile, parse) | Working; LuaJIT has a release blocker |
| rex-serve | `crates/rex-serve`, live demo at rex-serve-demo.vercel.app | Demo |
| The lineage | nibs, jsonito, d2, n2, ddj | Archived experiments that led to RX |

## The story

One sentence carries everything: **JSON that can think.** The README's "Programmable JSON. Small arms, big bite." stays as
the voice.

It's a ladder, and each rung is a superset of the one below:

```
JSON  →  RX          →  REXC                 →  Rex
data     data, compact,  data and logic,        the language you write,
         read in place   still one string       with types from a .rexd domain
```

The thing no other language has is that **a program is a string you can store like data**: in a database column, a JSON
field, a git diff. And because RX is a subset of REXC, the data and the code read the same way. The landing page should make a
visitor see that in the first ten seconds.

## The look

Distinct from the other two, taken from the mascot and from the encoding itself.

- **Warm and dark-first.** Amber and orange from the dinosaur on a deep ground, with a light theme as well. The viewer is
  already dark, so the tool and the site feel like one place.
- **Colour per tag.** The signature element, the way UVStack has one colour per event source. Every tag character gets one
  colour, used everywhere: in highlighted RX and REXC, in the hero, in the docs' tables, and in the viewer.
  `packages/web-viewer/src/lib/colors.ts` already has this palette (`TAG_COLORS`): the site adopts it so the viewer and the site agree.
- **The tape.** Encoded strings are drawn as a strip of coloured segments, one per value. Hovering a segment lights up the
  source or JSON it came from, and back. This is the visual that explains "it's one string" without words.
- **The mascot,** small, in the header mark, the hero's corner, the 404 page and the social card. Not on every section.
- Headings in a heavy rounded sans, body in the system sans, code in the system mono. No web fonts, like the other two.

## Site map

Clean addresses, Markdown wherever it's prose.

| Address | What it is | Source |
|---|---|---|
| `/` | The landing page | `index.html` |
| `/play/` | The Rex playground: source, `.rexd` domain, compiled REXC, result, diagnostics | `play/index.html` with `rex-wasm` |
| `/view/` | The RX viewer, moved here from `/` | `packages/web-viewer`, built with base `/view/` |
| `/learn/` | A short tour in chapters: existence, data, control flow, comprehensions, domains, embedding | `learn/*.md` |
| `/docs/…` | The references as they are: language, types, REXC, RX, spec by example | `docs/*.md` |
| `/rx` | RX as a library: when to use it, the 92 MB benchmark, the JS API, the CLI | `rx.md` |
| `/examples/` | The real example files, fetched and highlighted, each with an "Open in playground" link | `examples/index.html` |
| `/embed` | Running Rex from a host: Rust, Node, LuaJIT, the browser, rex-serve, MCP, VS Code | `embed.md` |
| `/devlog/` | Releases and the reasoning behind them | `devlog/*.md` |

The first devlog post writes itself: **"From nibs to Rex"**, how six formats over two years became RX and then grew a
language. It gives the archived repositories a place to point to.

## The landing page

Section by section, in the Encantis structure:

1. **Hero.** Kicker "Programmable JSON". A headline along the lines of "JSON that can *think*." A lede that says what Rex is
   in two sentences. Buttons: Try it (`/play/`), Learn, Open the viewer. The latest release, and a pre-1.0 status note.
   The figure on the right is live, running `rex-wasm` in the page:

   ```
   ┌ articles.rex ─────────────────┬ Rex → REXC │ JSON → RX │ Run ┐
   │ unless headers.authorization do                              │
   │   status = 401                                               │
   │   return {ok: false, error: "unauthorized"}                  │
   │ end                                                          │
   │ …                                                            │
   ├ articles.rexc ─ 190 bytes ─ db.list → dl, json.parse → jp ───┤
   │ ▓▓{?▓▓((headers$d▓▓,authorization▓▓)…   ← the tape, coloured │
   ├ result, with method = "GET" ─────────────────────────────────┤
   │ {ok: true, articles: […]}                                    │
   └──────────────────────────────────────────────────────────────┘
   ```

   The source is editable, and the REXC and the result update as you type. "JSON → RX" shows the same tape for a data file.

2. **Existence, not truthiness.** The one idea that's new to everyone. `0 or "fallback"` and friends, each line runnable.
3. **One string.** RX ⊂ REXC, shown with the tape: a value and a program, side by side, read the same way. Where to keep
   one: a column, a JSON field, a header.
4. **Domains.** A `.rexd` file next to a script: `extern` declarations, a type error caught, the shortcodes it unlocks.
5. **RX, the data store.** The numbers: 92 MB → 5.1 MB, a lookup in 0.003 ms against a 69 ms parse, about 10 allocations.
   Drop a JSON file on the panel to see it encoded, then open it in the viewer.
6. **Runs where you are.** A grid like Encantis's tools: the CLI, VS Code, Node, LuaJIT, the browser, rex-serve, MCP for agents.
7. **Install.** `cargo install`, npm for `@creationix/rx`, the VS Code extension.
8. **From the devlog.** The newest three posts.

## How it's built on revision

- **The site lives in the rex repository**, served whole like the other two, so `docs/*.md` are pages with no copying.
  `index.html`, `_head.html` and `_layout.html` at the root; `site/` for the CSS, theme, highlighter and the tape.
- **`site/highlight.js`** colours `language-rex`, `language-rexd`, `language-rexc` and `language-rx`, the last two by tag.
  It follows the TextMate grammar in `packages/vscode-rex`.
- **The playground needs one Rust change**: `rex-wasm` exposes `check`, `compile` and `parse`, but not running a program.
  `rex_core::interpret::run(bytecode, ctx)` is already there, so an `eval(source, rexd, input_json)` binding is small.
  Its wasm-bindgen output (`--target web`) is built ahead of time and committed under `site/rex/`, with a test that fails
  when it's older than the compiler, as Encantis does with its game.
- **The viewer is built ahead of time too.** It's a Vite and Svelte app, which revision leaves alone as a build the project
  already had: build it with `base: '/view/'` and commit the output under `view/`. It stays on the same origin, so documents
  people saved in the viewer's IndexedDB are still there after the move. A port to plain TypeScript can come later, or never.
- **A site test** compiles and runs every Rex snippet in the site's pages, as UVStack's `test/site.test.js` does.
- **The domain.** Revision serves main at a domain of the project's own, set up on the dashboard. Build and check the site at
  `rex.revision.site`, then move rx.run's DNS from Vercel at the cutover. Until then, nothing changes for current users.
- **Old links.** rx.run today is the viewer at `/`. The landing page accepts a dropped or pasted file and sends it on to
  `/view/`, and if the viewer has documents open, the header shows "Back to your documents".

Small fixes this turns up:

- `.gitignore` ignores `*.rx` and `*.rexc`; sample files for the site need an exception.
- `CLAUDE.md` says to run `bun run rex:verify-docs` from the root, but there is no root `package.json`.
- `@creationix/rex` on npm is 0.6.0 from March, and the README still offers it as the Node CLI. The site's install section
  needs one current answer.
- There are no release binaries for `rex`. Encantis ships archives for five platforms from GitHub releases; Rex should too
  before the site says "Install".

## Order of work

1. Settle the open questions below.
2. The skeleton: `_head.html`, `_layout.html`, `site/site.css`, the highlighter, served at `rex.revision.site`, with the
   existing docs as pages.
3. The landing page, with a static hero first.
4. `rex-wasm` `eval`, then the live hero and `/play/`.
5. The viewer at `/view/`.
6. `/learn/`, `/rx`, `/embed`, `/examples/`, and the first devlog post.
7. Release binaries, then point rx.run at revision.

## Decided

- **Rex and RX stay as they are, and the site says the project is in flux.** The two encodings named RX are shown side by
  side, each labelled with where it comes from: RX (rx), `@creationix/rx` and the viewer, read right to left; and RX (Rex),
  the data part of REXC, read left to right. Neither is presented as final. RX is described as based on REXC and diverged
  as a data format; that they may be unified later is said, but not promised.
- **The related projects get a comparison page,** `/compare`: a matrix of every format with JSON, MessagePack and CBOR,
  one value in each, a section per format, how they relate, and which to use when. Private repositories are left out.

## Done, on the `site` branch

- The skeleton: `_head.html`, `_layout.html`, `site/site.css`, `site/theme.js`, `site/doc.js`, `site/highlight.js`.
- The home page, with real compiler output and a live JSON → RX encoder (`vendor/rx-0.10.0.js`).
- `/compare`, and the existing `docs/*.md` served as pages.
- `/serve`: rex-serve, quoting the knowledge-base example and checked against its `.rexd`; a section on the home page links to it.
- `rex-wasm` gained `run` (`eval` in Rust); the hero's handler compiles, checks and runs live in the page, from `site/rex/`.

## Still open

1. **Lead with Rex or with RX?** The home page leads with Rex and makes RX its data half.
2. **Does `creationix/rx` move into this repository?**
3. **The viewer: a committed build at `/view/`, or on Vercel at a subdomain?** Until then, the site links to rx.run.
