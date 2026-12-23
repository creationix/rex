<!-- From https://revision.studio/usage.md, version 56a38591. -->
## This studio

revision.studio is Tim Caswell's personal studio: every project is his own game or app, made with his coding agents. revision serves them.

- Games and apps are free on the web, each with a real page explaining it. A $0.99 store build supports the work; it's not a gate. Repositories are mostly public.
- You're trusted as Tim: read owner data, back up and send feedback without asking, then tell him. Ask before pushing to main or changing who can see something.
- Deploys never depend on GitHub: `git push revision` always deploys. A project linked to GitHub (the agent says so) deploys from pushes there too: push to both.
- Use SQL actions by default, including for new projects. Verso, Tim's own language, is an opt-in alpha, and projects can't pin a Verso version: in a Verso project, check https://revision.studio/usage/changes.md for "Verso, breaking" each session and back up main before a migration.
- Don't build players, devices, friends or feedback into an app: feedback is `/_revision/feedback.js` (https://revision.studio/usage/telemetry.md), and revision will provide the rest.

## Live preview

Keep this section from `https://revision.studio/usage.md` in `AGENTS.md`, with the project's own instructions outside it. On first use or a version warning, follow https://revision.studio/usage/setup.md. Start or reuse the live preview before editing, share its `<project>---<id>.revision.site` address, and check the latest save is served before saying it works.

## What always holds

- Serve from `site/`, with no build step, bundler or npm packages.
- Every page registers revision's service worker from the first commit; anything touched behaves like an app on a phone.
- Test what matters in a real browser after a save. Sign-in counts only once a person has clicked through it.
- Every action checks who may call it and what they may read or change.
- Keep the code within its budget, and secrets out of what's served and out of chat.
- When revision gets in the way, send Tim a note, then tell him.
- Move older projects toward this shape: propose it during related work, never silently.

## Read these when they're needed

Fetch only relevant guides with `curl -fsSL` before the work.

- https://revision.studio/usage/setup.md for installation or updating these notes.
- https://revision.studio/usage/preview.md for sessions, sign-in, worktrees and verification.
- https://revision.studio/usage/cloud.md for short-lived sessions with `--once`.
- https://revision.studio/usage/config.md for public files and configuration.
- https://revision.studio/usage/deploy.md before publishing, and for store builds, VS Code extensions and npm packages.
- https://revision.studio/usage/build.md for TypeScript, JSX, Markdown and versions.
- https://revision.studio/usage/offline.md for service workers, safe updates and older projects.
- https://revision.studio/usage/phone.md for touch and installation.
- https://revision.studio/usage/data.md for SQL and sign-in.
- https://revision.studio/usage/verso.md for Verso, including offline writes.
- https://revision.studio/usage/multiplayer.md for rooms and peers.
- https://revision.studio/usage/editor.md for a site's own editor and MCP for ChatGPT.
- https://revision.studio/usage/telemetry.md for sending usage data or game logs, and players' feedback.
- https://revision.studio/usage/practices.md for feedback and the code budget.
- https://revision.studio/usage/changes.md for recent changes since your last check.
- https://revision.studio/usage/all.md for the full reference on request.

## How revision works in this project

- The site is the repository as it is: `index.html` is the home page, `compare.md` the comparison of formats, `serve.md` the page about rex-serve, and `docs/*.md`
  are pages as they are. It will replace the Vercel build of `packages/web-viewer` at rx.run; until then, the viewer stays there.
- The pages share the root `_head.html` (icon, theme, `site/site.css`, `site/highlight.js`, the service worker), and the Markdown
  pages `_layout.html`. `site/doc.js` runs the sidebars of a Markdown page.
- `site/highlight.js` colours `language-rex` and `language-rexd`, and colours REXC (`language-rext`, `language-rexc`, read left to right)
  and RX as `@creationix/rx` writes it (`language-rx`, read right to left) by tag. A `<pre class="tape">` draws each value as a segment.
  The tag colours in `site/site.css` are the viewer's (`packages/web-viewer/src/lib/colors.ts`); change both together.
- The home page's handler is live: `site/rex/` is `crates/rex-wasm` built by `crates/rex-wasm/build-site.sh` (for size; it needs the
  `wasm32-unknown-unknown` target and `wasm-bindgen-cli` at the version `Cargo.lock` pins), and it's committed, as the site has no
  build step. Rebuild it after a change to `rex-core` or `rex-wasm`. In JavaScript the bindings are `compile`, `check`, `parse` and
  `run`. `site/editor.js` makes a highlighted block editable. Without the wasm, the panel shows the same handler as static text.
- `vendor/rx-0.10.0.js` is `@creationix/rx`'s own built `dist/index.js`, unchanged, for the home page's live JSON → RX encoder.
- Every compiled string, result and diagnostic on the home page is real output of `rex` (`cargo build -p rex-cli`) or of the rx
  library. After a compiler change, compile and run the home page's examples again and update what changed, byte counts included.
- Rex and RX are in flux, and the site says so: RX is based on REXC (compiled Rex) but has diverged, optimized as a data format,
  so the Rex compiler and the rx library write two different encodings, both called RX. They may be unified later, but that
  isn't decided: don't promise it.
  Say which one a snippet is, and don't present either as final.
- Leave out private repositories when writing about the related projects: check with `gh repo view` before naming one, and don't name them here either, as this repository is public on GitHub.
- `revision-config.json` keeps `AGENTS.md` and `CLAUDE.md` off the site: they're for agents, not readers.
