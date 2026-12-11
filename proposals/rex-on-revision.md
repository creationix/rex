# Rex on revision: a proposal

Draft, 2026-12-10, revised 2026-12-11 after a review against revision's code. Nothing here is decided.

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
- **Bounded by steps as well as time.** Every operation spends gas, so a runaway loop stops at the same step every time,
  whatever the server's load. The 5 seconds still hold over the whole run, as a second limit.
- **Public code as the guard.** It is revision's model for SQL already: the file is in the repository, anyone can read
  it, and what it checks is all the protection there is. Rex keeps that model and adds the checks SQL is awkward at.
- **Checked before it runs.** The checker holds every file to `revision.rexd`: a misspelt name, a wrong argument, a value
  that may be missing, a write to something read-only, all as `file:line:col: error: ...` on save. Revision's main user
  is a coding agent, and this is the feedback it works best with. `revision.rexd` plays the part `sql.d.ts` plays now.
- **Small, and in Rust.** The core is a Rust interpreter with no dependencies at run time, so a Rust server links it in
  directly. It also builds as a 341 KB wasm module, which is what rx.run's home page runs in the browser. Programs
  compile to REXC, one printable string, a few hundred bytes for a handler, so revision can compile once at publish and
  keep only that.

## Actions

An action is `_sql/actions/<name>.rex`. A page calls it as it calls any action, `await sql("publish-quiz", {...})`, at the
same address, `/_revision/sql/publish-quiz`. The example is the kind of action SQL is bad at: a nested document checked
all the way down ([`examples/_sql/actions/publish-quiz.rex`](examples/_sql/actions/publish-quiz.rex)).

```rex
// @signed-in
type Question = {prompt: str, choices: [str], answer: int}
extern title: str
extern questions: [Question]

unless title.size > 0 and title.size <= 100 do
  refuse("A quiz needs a title, of at most 100 letters")
end
for i, q in questions do
  n = i + 1
  unless q.choices.size >= 2 and q.choices.size <= 6 do
    refuse(`Question ${n} needs from 2 to 6 choices`)
  end
  unless q.answer >= 0 and q.answer < q.choices.size do
    refuse(`Question ${n}'s answer isn't one of its choices`)
  end
end
saved = sql.run("insert-quiz", {owner: _user, title: title, questions: json.stringify(questions)})
{id: saved.lastInsertRowid}
```

- **Parameters are the file's own `extern`s**, read-only, with types, and lists and objects arrive as values, not as
  JSON text. The server checks a call against them before it runs. JSON `null` arrives as `none`, so a parameter that's
  `T | none` may be sent as `null` or left out. One that isn't is refused if it's missing, `null` or of the wrong type.
- **Who's calling** is `_visitor`, `_user`, `_name`, `_picture`, `_provider` and `_owner`, as in SQL, set by the server and
  never by the page.
- **Guards** are the same comment lines, with `//`: `// @signed-in`, `// @owner`, `// @notify-owner ...`. Under
  `@signed-in` the checker would know `_user` is a `str`. `-- @require` becomes `refuse(message)`.
- **Data is the project's SQL actions**, called by name with `sql(...)` or `sql.run(...)`, as the same caller and under
  their own guards. The name must be written out: revision would generate the list of the project's actions into its
  `revision.rexd`, as it generates `sql.d.ts` now, so a misspelt name, or one computed at run time, is an error on save.
  At publish, revision also checks that each call sends every parameter that action needs.
- **A GET only reads.** A Rex action called with GET gets what a page gets: no `sql.run`, no `http.fetch`. The same
  holds for the agent's read-only calls.

### What a page gets back

The same as from a SQL action, so the page's code doesn't change when an action moves from one to the other:

- **An answer** is the run's last value, which should be an object. It comes back as the one row:
  `const [quiz] = await sql("publish-quiz", {...})`, as from a SQL action ending in `INSERT ... RETURNING id`. `run()`
  gives `{rows: [answer], changes, lastInsertRowid}`, where `changes` counts the run's `sql.run` calls together and
  `lastInsertRowid` is `null`.
- **`refuse(message)`** answers `{"error": message, "refused": true}`, exactly as a failed `-- @require` does.
- **An error of the action's own**, `status = 409` and `return {error: "..."}`, answers with that status and body, so
  `sql()` throws, as it does on any `{"error": ...}`.
- **A failed run** (out of gas or time, or a value missing where one was required) answers 500 with
  `{"error": message}`, and the message names the file and line.

### `-- @internal`: the SQL a Rex action relies on

Every SQL action is public, so a Rex action's checks protect nothing if the SQL action it calls can be called directly:
`insert-quiz` would take any quiz from anyone. So a SQL action can be marked:

```sql
-- @internal
INSERT INTO quizzes (owner, title, questions) VALUES ($owner, $title, $questions);
```

An `@internal` action answers only calls from the project's Rex actions, never a page, and its other guards still
apply. With it, a Rex action can be the only way to a table, and its checks are the guard. This is the line that makes
Rex actions worth having, so it comes with them, in phase 1.

### A Rex action is not a transaction

Each SQL action is one transaction, and a Rex action is several: if the run stops between two `sql.run` calls (gas runs
out, the 5 seconds end, a fetch fails), the first stays done. This needs saying loudly, in the notes for agents, because
"an action happens entirely or not at all" is true of every SQL action today.

What must happen together goes in one SQL action. Around a call to another service, the pattern is: record the intent,
make the call with the intent's id as its idempotency key, then record the result
([`examples/_sql/actions/checkout.rex`](examples/_sql/actions/checkout.rex)):

```rex
checkout = sql.run("start-checkout", {user: _user}).lastInsertRowid
unless checkout do refuse("Couldn't start the checkout") end

res = http.fetch("https://api.pay.example/v1/checkouts", {
  method: "POST"
  headers: {
    authorization: `Bearer ${key}`
    content-type: "application/json"
    idempotency-key: `checkout-${checkout}`
  }
  body: json.stringify({reference: checkout, items: cart})
})
session = res.status == 200 and json.parse(res.body)
unless session and session.id and session.url do
  sql.run("fail-checkout", {checkout: checkout})
  status = 502
  return {error: "The payment provider didn't answer as expected"}
end
sql.run("save-checkout", {checkout: checkout, session: `${session.id}`})
```

If the run stops after `start-checkout`, its row is the record that it did, and the checkout can be sent again without
a second payment. Checks that only guard against a race, such as "is this slug taken" before an insert, belong in a
`UNIQUE` constraint instead, with no Rex at all.

### Webhooks

A payment provider answers a checkout by calling the project back, with a body of its own and a signature in a header.
That isn't a JSON call with parameters, so an action also gets `request.body` and `request.headers`, as they arrived
([`examples/_sql/actions/payment-webhook.rex`](examples/_sql/actions/payment-webhook.rex)):

```rex
key = secrets.pay-webhook
sent = request.headers.x-signature
unless key and sent and crypto.equal(crypto.hmac(key, request.body), sent) do
  refuse("The signature doesn't match")
end
event = json.parse(request.body)
when event.type == "checkout.completed" do
  sql.run("mark-paid", {session: `${event.session}`})
end
{ok: true}
```

`mark-paid` is `@internal`, so the signature check can't be stepped around.

## Why Rex doesn't write SQL

Rex reaches the database only through the project's SQL actions, by name: `sql("article", {slug: slug})`. It never holds a
query of its own. That's on purpose:

- **The SQL stays where revision already guards it.** Each action is a `.sql` file with its parameters and its
  `-- @signed-in`, `-- @owner`, `-- @require` and `-- @internal` lines, and those apply the same whether a page or a Rex
  action calls it. There's one set of rules for the data, not two.
- **No SQL built from strings.** A query can't be assembled from what a caller sent, so there's no SQL injection to
  defend against.
- **Checked by name.** Every call names an action that exists, with the parameters it needs, before anything runs.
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
- **`[name]` segments** are new to revision. A real file always comes first: `/articles/index.html`, if there is one,
  answers `/articles/index`, not `[slug].rex`. Between two patterns, the one with fewer `[name]` segments wins. Revision
  would declare `params` per page from its path, so in `[slug].rex`, `params.slug` is a `str`.
- **`layout(title, body)`** puts the page in the project's `_layout.html`, as a Markdown page is.
- **`html`** is a tag that escapes everything put into it unless it's marked with `html.raw`.
- **Pages only read.** A page may call SQL actions that only read, and doesn't get `http.fetch`, secrets, `sql.run` or
  `request`. So a page is cheap and can't change anything when a link is followed. Anything that changes data is an
  action, which the page's script calls.
- **Caching:** a page that reads none of `_visitor`, `_user` or the rest is the same for everyone, and can be cached like
  any page; revision's service worker can keep the last one, so a page seen once still opens offline. A page that reads
  them differs per caller, so it's cached privately, in that browser only, and never shared.
- **Headers:** a page may set `content-type`, `cache-control` and `location`, and nothing else: never a cookie, and never
  one of the security headers revision sets.

## Secrets and other services

- **Secrets** (`secrets.pay`) are set on the project's page in the dashboard, never in the repository, and only actions
  read them. Every address of a project is a world of its own, and anyone who can push a branch can write
  `return {key: secrets.pay}` in it. So live values exist at the project's main address, and its domains, only. Every
  other address, a branch, a session or a commit, gets a second set, of test values, or none. That's why a secret is
  `str | none` and the examples check it.
- **`http.fetch`** reaches only the hosts the project lists in `revision-config.json`, in the repository, where anyone can
  read them:

  ```json
  { "fetch": ["api.pay.example"] }
  ```

  So an action can't be turned into an open proxy, and a call made from revision's servers can be traced to the commit
  that allowed it. Beneath the list, the rules still hold: HTTPS only; the name is resolved once and must not be a
  private, loopback or link-local address, or revision's own; redirects aren't followed. Pages and GETs don't fetch.

## Limits

What SQL actions have today stays: 5 seconds, 10,000 rows from a SQL action, 256 MB of database. Rex adds, for each
run:

- **Time:** 5 seconds over the whole run, fetches included. The interpreter checks the deadline itself, at each step and
  after each call to the host, and each fetch gets a timeout no longer than what's left.
- **Gas:** a budget of steps, a million to start with, which is rex-serve's default.
- **Memory:** a budget of what the run allocates, counted by the interpreter. A run keeps everything it built until it
  ends, so the budget counts intermediate strings too.
- **Depth:** a cap on how deeply calls and expressions nest, so nothing can run the server's own stack out.
- **Calls:** a cap on SQL calls and fetches per run, a cap on the size of a fetch's answer, and a rate limit on fetches
  per action and caller.
- **How many at once:** a cap on runs at the same time, per address and overall. Past it, a call is answered 503 at
  once rather than queued.
- **No state between runs** except the database. Each run starts with a fresh heap.

## How revision runs it

Revision's server is to be rewritten in Rust, and this plans for that server:

- **rex-core is linked in**, not run as wasm. Each run gets a worker thread from a bounded pool, and the host's
  functions (`sql`, `http.fetch`) are ordinary calls that wait for their answer on that thread. Rex needs no way to
  pause a run and resume it later.
- **A run never holds the database between calls.** Each `sql()` takes a connection, runs that one SQL action as its
  transaction, and gives the connection back, so no lock is held across a fetch or between two calls.
- **Untrusted code, in revision's own process.** Every compiled file comes from someone's repository. So each run is
  wrapped so that a panic in the interpreter fails that run only; the reader of compiled Rex is fuzzed; and the
  interpreter has no `unsafe` code, which is true today.
- **Checking happens in revision.** On save, the agent asks revision to check the changed files, so the check is always
  the server's own Rex, and the agent needs nothing new.
- **The wasm build stays** for where there's no Rust, the browser above all, and gives the same answers as the native
  build: the language's spec examples run against both.

If phase 1 is to come before the rewrite, it would run on today's server with the wasm build. There, `sql()` and fetch
are asynchronous, so Rex would have to pause at a call to the host and resume with its answer, which it can't do yet.
That work would be thrown away with the rewrite, so it's better to land Rex in the new server.

## Checking, deploying and versions

- **On each save**, revision checks every changed `.rex` file against `revision.rexd`, and the agent prints the errors as
  it prints anything else. At a session's address, a file with errors answers 500 with its first error, and the last
  good version of a changed file keeps running until it's fixed: rex-serve does both today.
- **On a push**, a file with errors stops the deploy, as a changed migration does, and the address keeps what it served.
  So a deploy never serves code that didn't check.
- **Versions:** Rex is pre-1.0 and changing; this week alone, host shortcodes became capitalised and middleware data
  moved to `locals`. A deploy is compiled once and keeps its compiled form. But every commit's address keeps serving, so
  pinning a Rex version per commit would mean revision carries every Rex it ever shipped. Instead, compiled Rex gets a
  version marker, and one interpreter reads every older compiled form. Until Rex is 1.0, revision says plainly that a
  Rex file at an old commit's address may stop running after a breaking change. `revision.rexd` is versioned like
  `sql.d.ts`, and the agent says when a copy is out of date.

## The demo, ported

The rex-serve demo is about fifteen routes, a middleware chain, an articles API on a key-value store, and a WebSocket
channel. On revision:

| The demo | On revision |
|---|---|
| `_layouts/page.html`, `_content/*.md`, `style.css` | As they are: `_layout.html`, Markdown pages and static files |
| `index.rex`, `tour/*.rex` (`template.render`, `fs.read`, `html.highlight`) | Rex pages with `layout()`. Highlighting moves to the page's script, as rx.run's does; a tour page that only explains can become Markdown |
| `api/articles.rex`, `api/articles/[slug].rex` (`db.get`, `db.set`, `db.del`, `db.list`) | A table and SQL actions: `article`, `articles`, `insert-article`, `update-article`, `delete-article`. They need no Rex: their checks are `-- @require` lines, and a taken slug is a `UNIQUE` constraint |
| `api/_middleware.rex` (an API key from a secret) | `// @signed-in`, or `@owner`, on the actions that change things. No key to keep |
| `_middleware.rex` (request id, security headers, `?view-source`) | Revision's: it sets the headers, and every file's source is served already |
| `_ws/cursors.rex` with `kv.publish` | A room. The y-mirroring moves into the page |
| `tour/deseret.rex` (`http.fetch` to a translation service) | A Rex action that calls the service, listed in `"fetch"`, and a page whose script calls the action |
| `health.rex` | Not needed |

What the port shows is that most of the demo becomes ordinary revision (Markdown, SQL actions, rooms), and Rex is left
where it's needed: pages rendered from data, and actions that talk to other services. The tour's text, which explains
rex-serve, would be rewritten to explain the same ideas on revision.

## Phases

1. **Rex actions,** without secrets or `http.fetch`: parameters, guards, `sql()` with names checked, `refuse()`,
   `-- @internal`, answers as above, and GETs that only read. Useful at once for checks SQL is awkward at.
2. **Pages,** with `[name]` segments, `layout()`, private caching and the header list. Pages only read, hold no secrets
   and reach nothing outside, so they're the lower-risk half, and the demo port needs them.
3. **Secrets, `http.fetch` and webhooks,** with the host list, test values away from main, and `request`. Nearly all the
   work against abuse is here.

## What Rex needs first

- **A version marker in compiled Rex,** before anything is stored: one reader for every older form.
- **Limits inside the interpreter.** Gas exists. A deadline checked at each step and after each host call, a memory
  budget, and a depth cap don't yet.
- **Safe with untrusted compiled code:** fuzz the reader; make it refuse text that isn't UTF-8, which it reads as an
  empty string today; keep `unsafe` out of the interpreter.
- **Value ↔ JSON** in `rex-core`. rex-serve has it (`value_to_json`, `json_to_value`); every host needs it.
- **Parameters by action name.** The checker already holds names to a list of literals, as in `revision.rexd`'s
  `Action`. To check each action's parameters too, a domain would need to give `sql` a signature per name. Until then,
  revision checks them at publish.
- **The same answers from native and wasm:** run `docs/spec-by-example.md` against both builds.
- **Known checker gaps:** this week's fixes closed several (narrowing through `s.id` and on the right of `and`, a
  string's `size`, an object with a field that may be missing passed as a map, branch merges). Expect more of that kind
  while Rex is pre-1.0.

## Open questions

- **When:** does phase 1 wait for revision's Rust server, or come first on today's server as a throwaway?
- **Shared code:** there's no `_middleware.rex` for actions, as hidden code that runs first breaks "read one file to know
  what it checks". If checks repeat too much, a later step could add an include by name, visible in the file that uses
  it.
- **The answer as one row:** is that the right fit, or should a Rex action have an answer shape of its own?
- **`request`:** should every action get it, or only one that says it takes a raw body, so that the others keep their
  parameters checked?
