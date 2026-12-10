# Rex on revision: a proposal

Draft, 2026-12-10. Nothing here is decided.

The idea: make Rex part of revision, as the code a project runs on the server where SQL isn't enough, and prove it by
porting the rex-serve demo to an ordinary revision project. Revision's server side today is SQL only: migrations, and
actions that are one or more statements, each a public file, with the SQL as the only guard. This keeps all of that, and
adds `.rex` files in two places:

- **Actions** in `_sql/actions/`, beside the `.sql` ones, called the same way, for logic, calls to other services and
  secrets.
- **Pages**: a `.rex` file among the site's files answers a GET with HTML, for pages rendered from data.

It is deliberately not a JavaScript runtime. No packages, no event loop, no timers, no sockets, nothing reachable that
the host didn't declare.

The draft of what revision would give a program is [`revision.rexd`](revision.rexd), and the examples below are in
[`examples/`](examples). Every one of them type-checks against it with `rex check --domain revision.rexd`.

## Why Rex fits

- **Nothing by default.** A program reaches only what its domain declares: no imports, no globals, no filesystem. A JS
  isolate starts with everything and has to be fenced in.
- **Bounded by steps, not time.** Every operation spends gas, so a runaway loop stops at the same step every time,
  whatever the server's load. That's a sharper limit than a wall clock.
- **Public code as the guard.** It is revision's model for SQL already: the file is in the repository, anyone can read
  it, and what it checks is all the protection there is. Rex keeps that model and adds the checks SQL is awkward at.
- **Checked before it runs.** The checker holds every file to `revision.rexd`: a misspelt name, a wrong argument, a value
  that may be missing, a write to something read-only, all as `file:line:col: error: ...` on save. Revision's main user
  is a coding agent, and this is the feedback it works best with. `revision.rexd` plays the part `sql.d.ts` plays now.
- **Small and portable.** The core is a Rust interpreter, also built as a 341 KB wasm module (what rx.run's home page
  runs in the browser) and a LuaJIT binding. Programs compile to REXC, one printable string, a few hundred bytes for a
  handler, so revision can compile once at publish and keep only that.

## Actions

An action is `_sql/actions/<name>.rex`. A page calls it as it calls any action, `await sql("add-article", {...})`, at the
same address, `/_revision/sql/add-article`, so a page can't tell a Rex action from a SQL one, and an action can move from
one to the other without the page changing.

```rex
// @signed-in
extern slug: str
extern title: str
extern body: str

unless slug.size <= 60 do
  refuse("A slug is at most 60 letters")
end
when sql("article", {slug: slug}).0 do
  status = 409
  return {error: "That slug is taken"}
end
sql.run("insert-article", {slug: slug, title: title, body: body, author: _user})
{ok: true, slug: slug}
```

- **Parameters are the file's own `extern`s**, read-only, with types. The server checks a call against them before it
  runs: a missing parameter, or one of the wrong type, is refused, as a missing SQL parameter is. One that's
  `T | none` may be left out.
- **Who's calling** is `_visitor`, `_user`, `_name`, `_picture`, `_provider` and `_owner`, as in SQL, set by the server and
  never by the page.
- **Guards** are the same comment lines, with `//`: `// @signed-in`, `// @owner`, `// @notify-owner ...`. Under
  `@signed-in` the checker would know `_user` is a `str`. `-- @require` becomes `refuse(message)`, which answers
  `{"error": message, "refused": true}` as a failed `@require` does.
- **Data is the project's SQL actions**, called by name with `sql(...)` or `sql.run(...)`, as the same caller and under
  their own guards. Rex never writes SQL itself, so the SQL stays in `.sql` files, where it is now.
- **Each SQL action is its own transaction; a Rex action is not one.** What must happen together goes in one SQL action.
  This keeps a transaction from being held open across a call to another service.
- **Answers** are the last value, as JSON, with `status` to set the status.
- **Secrets** (`secrets.stripe`) are set on the project's page in the dashboard, never in the repository, and only actions
  read them. **`http.fetch`** reaches other services from actions only. See Limits.

The case that motivates actions most: a call to a payment or mail service, with a key the page must never see, and the
result recorded in the database ([`examples/_sql/actions/checkout.rex`](examples/_sql/actions/checkout.rex)).

## Why Rex doesn't write SQL

Rex reaches the database only through the project's SQL actions, by name: `sql("article", {slug: slug})`. It never holds a
query of its own. That's on purpose:

- **The SQL stays where revision already guards it.** Each action is a `.sql` file with its parameters and its
  `-- @signed-in`, `-- @owner` and `-- @require` lines, and those apply the same whether a page or a Rex action calls it.
  There's one set of rules for the data, not two.
- **No SQL built from strings.** A query can't be assembled from what a caller sent, so there's no SQL injection to
  defend against.
- **One way in.** A page can call the same action directly. A Rex action adds logic around actions, but can't reach
  data that the project's actions don't already expose.
- **Transactions stay short.** Each SQL action runs as its own transaction, so none is held open across a call to
  another service.

The cost: a Rex action can't run a one-off query. It needs a SQL action for each one, a small file each. If that proves
too much, a later step could let a Rex action name a query file of its own, still never a string. It shouldn't come
before there's a need for it.

For comparison, rex-serve gives Rex a key-value store (`db.get`, `db.set`, `db.del`, `db.list(prefix)`: strings by key,
in one SQLite table or in Upstash Redis), with no queries at all. On revision, that role goes to SQL actions.

## Pages

A page is a `.rex` file among the served files that answers GET with HTML. `articles/[slug].rex` answers
`/articles/<anything>`, with the segment in `params.slug`:

```rex
article = sql("article", {slug: params.slug}).0
unless article and article.title do
  status = 404
  return layout("Not found", html`<h1>No article called ${params.slug}</h1>`)
end
layout(article.title, html`
  <h1>${article.title}</h1>
  ${html.raw(markdown.render(`${article.body}`))}
`)
```

- **Where it fits in addresses:** `/guide` already finds `guide.html`, then `guide.md`; `guide.rex` comes next. The source
  itself stays served at its own name, as every file is.
- **`[name]` segments** are new to revision. Revision would declare `params` per page from its path, so in
  `[slug].rex`, `params.slug` is a `str`.
- **`layout(title, body)`** puts the page in the project's `_layout.html`, as a Markdown page is.
- **`html`** is a tag that escapes everything put into it unless it's marked with `html.raw`.
- **Pages only read.** A page may call SQL actions that only read (as a GET to an action may), and doesn't get
  `http.fetch`, secrets, or `sql.run`. So a page is cheap, can't change anything when a link is followed, and its answer
  can be cached like any page's: revision's service worker can keep the last one, so a page seen once still opens
  offline. Anything that changes data is an action, which the page's script calls.

## Limits

What SQL actions have today stays: 5 seconds, 10,000 rows from a SQL action, 256 MB of database. Rex adds:

- **Gas:** a budget of steps for each call, a million to start with, which is rex-serve's default.
- **Memory:** a cap on what one run allocates. Rex doesn't have one yet; it's the first thing to add (below).
- **`http.fetch`:** HTTPS only; never a private, loopback or link-local address, or revision's own; a timeout inside the
  5 seconds; a cap on the answer's size; a few calls per run; and a rate limit per action and caller. Every action is
  public, so without these an action is an open proxy.
- **No state between runs** except the database. Each run starts with a fresh heap.

## Checking, deploying and versions

- **On each save**, the agent (or the server, as it receives the save) checks every `.rex` file against `revision.rexd`
  and prints errors as it prints anything else. At a session's address, a file with errors answers 500 with its first
  error, and the last good version of a changed file keeps running until it's fixed: rex-serve does both today.
- **On a push**, a file with errors stops the deploy, as a changed migration does, and the address keeps what it served.
  So a deploy never serves code that didn't check.
- **Versions:** Rex is pre-1.0 and changing; this week alone, host shortcodes became capitalised and middleware data
  moved to `locals`. Revision shouldn't promise more than Rex does, so a deploy is compiled once and keeps its compiled
  form, and `revision-config.json` pins the Rex it was written for, such as `"rex": "0.x"`, moved forward by the
  project's own commit. `revision.rexd` is versioned like `sql.d.ts`, and the agent says when a copy is out of date.

## The demo, ported

The rex-serve demo is about fifteen routes, a middleware chain, an articles API on a key-value store, and a WebSocket
channel. On revision:

| The demo | On revision |
|---|---|
| `_layouts/page.html`, `_content/*.md`, `style.css` | As they are: `_layout.html`, Markdown pages and static files |
| `index.rex`, `tour/*.rex` (`template.render`, `fs.read`, `html.highlight`) | Rex pages with `layout()`. Highlighting moves to the page's script, as rx.run's does; a tour page that only explains can become Markdown |
| `api/articles.rex`, `api/articles/[slug].rex` (`db.get`, `db.set`, `db.del`, `db.list`) | A table and SQL actions: `article`, `articles`, `insert-article`, `update-article`, `delete-article`. Most need no Rex: their checks are `-- @require` lines. A Rex action only where the logic outgrows SQL |
| `api/_middleware.rex` (an API key from a secret) | `// @signed-in`, or `@owner`, on the actions that change things. No key to keep |
| `_middleware.rex` (request id, security headers, `?view-source`) | Revision's: it sets the headers, and every file's source is served already |
| `_ws/cursors.rex` with `kv.publish` | A room. The y-mirroring moves into the page |
| `tour/deseret.rex` (`http.fetch` to a translation service) | A Rex action that calls the service, and a page whose script calls the action |
| `health.rex` | Not needed |

What the port shows is that most of the demo becomes ordinary revision (Markdown, SQL actions, rooms), and Rex is left
where it's needed: pages rendered from data, and actions that talk to other services. The tour's text, which explains
rex-serve, would be rewritten to explain the same ideas on revision.

## Phases

1. **Rex actions,** without `http.fetch` or secrets: parameters, guards, `sql()`, `refuse()`. Small, and useful at once for
   validation and logic that's awkward in SQL.
2. **Secrets and `http.fetch`,** with the limits above.
3. **Pages,** with `[name]` segments and `layout()`. The demo port needs this.
4. Maybe never: a Rex transform for room messages. A room relays as it is; logic belongs in the pages.

## What Rex needs first

- **A memory limit** in the interpreter, beside gas.
- **A stable compiled form:** a version marker in REXC, so a stored program says what reads it.
- **`revision.rexd` itself,** reviewed, with its shortcodes fixed for good.
- **Value ↔ JSON** in `rex-core`. rex-serve has it (`value_to_json`, `json_to_value`); every host needs it.
- **The checker in JavaScript,** if revision's agent is to check on save: the wasm build already has `check`.
- **Known checker gaps:** this week's fixes closed several (narrowing through `s.id`, a string's `size`, an object with a
  field that may be missing passed as a map, branch merges). Expect more of that kind while Rex is pre-1.0.

## Open questions

- Which runtime: native Rust, the wasm build, or both, depends on what revision's server is written in.
- **`null`:** JSON `null` is a value in Rex, not `none`. Does a parameter sent as `null` arrive as `none`, so that
  `T | none` covers both "left out" and "null"? Probably yes.
- **Shared code:** Rex has no imports, so a check repeated in many actions is repeated. Is a `_middleware.rex` for actions
  worth it, or are guards and SQL enough?
- **Pages and the agent:** should a page's answer be available to the coding agent as text, as Markdown pages are?
- **What a session sees:** are secrets per address (test keys at a session, live keys on main)? Probably they should be.
