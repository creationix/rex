# Rex on revision: a proposal

Draft, 2026-12-10, revised 2026-12-11 and 2026-12-14 after two reviews against revision's code. Nothing here is
decided.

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
  `T | none` may be sent as `null` or left out. One that isn't is refused if it's missing, `null` or of the wrong type,
  and so is a parameter the file doesn't declare. A GET sends its parameters in the address, as text: an `int`,
  `float` or `bool` parameter is read from that text, and a list or object parameter can't be sent by GET.
- **Who's calling** is `_visitor`, `_user`, `_name`, `_picture`, `_provider` and `_owner`, as in SQL, set by the server and
  never by the page.
- **Guards** are the same comment lines, with `//`: `// @signed-in`, `// @owner`, `// @notify-owner ...`. Under
  `@signed-in` the checker would know `_user` is a `str`. A `@notify-owner` line's `{$name}` holes take parameters that
  are text, numbers or booleans; a list or object there is an error on save. `-- @require` becomes `refuse(message)`.
- **Data is the project's SQL actions**, called by name with `sql(...)` or `sql.run(...)`, as the same caller and under
  their own guards. The name must be written out: revision would generate the list of the project's actions into its
  `revision.rexd`, as it generates `sql.d.ts` now, so a misspelt name, or one computed at run time, is an error on save.
  At publish, revision also checks that each call sends every parameter that action needs.
- **A GET only reads.** A Rex action called with GET gets what a page gets: no `sql.run`, no `http.fetch`. The same
  holds for the agent's read-only calls.

### What a page gets back

The same as from a SQL action, so the page's code doesn't change when an action moves from one to the other:

- **Rows.** The run's last value is the answer. A list of objects is the rows, so
  `for (const row of await sql("list-quizzes", {}))` works as it does now. An object is one row:
  `const [quiz] = await sql("publish-quiz", {...})`, as from a SQL action ending in `INSERT ... RETURNING id`. Anything
  else, a string, a number, `none` or a list of other things, is an error on save: the checker knows what the last value
  can be. `run()` gives `{rows, changes, lastInsertRowid}`, where `changes` counts the run's `sql.run` calls together
  and `lastInsertRowid` is 0, as from a SQL action that inserted nothing.
- **An action doesn't set its status.** It ends in one of three ways: an answer, which is 200; `refuse(message)`, which
  answers 400 with `{"error": message, "refused": true}`, exactly as a failed `-- @require` does; or
  `fail(status, message)`, which answers that status, from 400 to 599, with `{"error": message}`. So a returned object
  is always a row, whatever its fields are called, and `sql()` throws on the other two, as it does on any error.
- **A SQL action that fails inside the run** ends it, and the caller gets that failure as it is, with the same status
  and body: a broken `UNIQUE` constraint, or an inner `-- @require` that refuses, reaches the page as it would if the
  page had called that action itself. If a program needs to handle such a failure itself, a later step can add a form
  of `sql()` that hands it back instead.
- **Revision's own refusals are unchanged:** a guard that fails (`@signed-in`, `@owner`) is 403; a POST that isn't from
  the app's own pages is 403; a POST from the owner's agent is 405.
- **A failed run** (out of gas or time, or a value missing where one was required) answers 500 with
  `{"error": message}`, and the message names the file and line.

### `-- @internal`: the SQL a Rex action relies on

Every SQL action is public, so a Rex action's checks protect nothing if the SQL action it calls can be called directly:
`insert-quiz` would take any quiz from anyone. So a SQL action can be marked:

```sql
-- @internal
INSERT INTO quizzes (owner, title, questions) VALUES ($owner, $title, $questions);
```

An `@internal` action answers only calls from the project's Rex actions and Rex pages, never a browser, and its other
guards still apply. Called directly, it answers 403 with a message that names the guard, so an agent that tries learns
why. `sql.d.ts` leaves it out, and the owner's agent can't call it either; to read what an internal table holds, the
owner needs an `-- @owner` SELECT of its own.

With it, a Rex action can be the only way to a table, and its checks are the guard. This is the line that makes Rex
actions worth having, so it comes in the same change as the first Rex action, in phase 1. A Rex page may call an
`@internal` action that reads, and then the rows are as public as the page makes them.

### A Rex action is not a transaction

Each SQL action is one transaction, and a Rex action is several: if the run stops between two `sql.run` calls (gas runs
out, the 5 seconds end, a fetch fails), the first stays done. This needs saying loudly, in the notes for agents, because
"an action happens entirely or not at all" is true of every SQL action today.

What must happen together goes in one SQL action. Around a call to another service, the pattern is: record the intent,
make the call with the intent's id as its idempotency key, then record the result
([`examples/_sql/actions/checkout.rex`](examples/_sql/actions/checkout.rex)):

```rex
checkout = sql.run("start-checkout", {user: _user}).lastInsertRowid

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
  fail(502, "The payment provider didn't answer as expected")
end
sql.run("save-checkout", {checkout: checkout, session: `${session.id}`})
```

If the run stops after `start-checkout`, its row is the record that it did, and the checkout can be sent again without
a second payment. Checks that only guard against a race, such as "is this slug taken" before an insert, belong in a
`UNIQUE` constraint instead, with no Rex at all: when it's broken, the caller gets the constraint's error, as above.

### Webhooks

A payment provider answers a checkout by calling the project back, with a body of its own and a signature in a header.
That isn't a JSON call with parameters, so an action marked `// @raw` gets the call as it arrived, in `request.body` and
`request.headers`, and declares no parameters; `request` anywhere else is an error on save. Every other action keeps
its parameters checked ([`examples/_sql/actions/payment-webhook.rex`](examples/_sql/actions/payment-webhook.rex)):

```rex
// @raw
key = secrets.pay-webhook
sent = request.headers.x-signature
stamp = request.headers.x-timestamp
unless key and sent and stamp and crypto.equal(crypto.hmac(key, `${stamp}.${request.body}`), sent) do
  refuse("The signature doesn't match")
end
at = isInteger(json.parse(stamp))
unless at and time.now() - at <= 300 do
  refuse("The delivery is more than five minutes old")
end
event = json.parse(request.body)
when event.type == "checkout.completed" do
  sql.run("mark-paid", {session: `${event.session}`})
end
{ok: true}
```

- **What's signed** is the time and the body together, and the time is checked, so a delivery recorded once can't be
  played back later. `crypto.hmac` is HMAC-SHA256, as lower-case hex, and `crypto.equal` compares in a time that doesn't
  depend on where two strings differ.
- **Providers send the same event more than once,** so `mark-paid` must change nothing the second time. It's
  `@internal`, so the signature check can't be stepped around.
- **`request.headers`** has lower-case names, and leaves out `cookie` and `authorization`, which carry the address's
  sign-in, and everything revision's proxy adds, the caller's IP address among them: revision gives apps neither IP
  addresses nor email addresses. The body is capped, and a body that isn't UTF-8 is refused.
- **Revision's rule against POSTs from other sites lets webhooks through as it is:** a call with no `Origin` and no
  `Sec-Fetch-Site` header is a server's, as `curl`'s is. A browser's POST from another site is still refused.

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
- **`[name]` segments** are new to revision, and come last. For `/articles/x`, the order is `x.html`, `x.md`, `x.rex`,
  then a real folder `x` (its `index.html`, `index.md` or `index.rex`), and only then `[slug].rex`. A folder with no
  index stays the error page it is today, and doesn't fall through to the pattern.
- **What a `[name]` never matches:** a segment with a dot in it, as revision's clean addresses already apply only to a
  last segment with no extension, so `/articles/missing.png` is still not found and a root `[page].rex` doesn't answer
  `/robots.txt`; a segment that starts with `_` or `.`; anything `revision-config.json` excludes; and an empty segment,
  so `/articles/` isn't a slug. `/_revision/...` is revision's own, decided before any pattern is tried.
- **Between two patterns,** the one with fewer `[name]` segments wins, and between two with as many, the one whose first
  literal segment comes earlier: for `/a/x`, `a/[b].rex` over `[a]/x.rex`.
- **`params`** are percent-decoded, and a decoded `/` is refused. Revision would declare them per page from its path, so
  in `[slug].rex`, `params.slug` is a `str`. The pattern's own address, `/articles/[slug]`, runs the page with that
  slug like any other; the source is at `/articles/[slug].rex`.
- **`layout(title, body)`** puts the page in the project's `_layout.html`, as a Markdown page is.
- **`html`** is a tag that escapes everything put into it unless it's marked with `html.raw`.
- **Pages only read.** A page may call SQL actions that only read, and doesn't get `http.fetch`, secrets, `sql.run` or
  `request`. So a page is cheap and can't change anything when a link is followed. Anything that changes data is an
  action, which the page's script calls.
- **`status`** is the page's to set, 200 unless it does, and a 404 a page sets counts as a 404.
- **Caching:** a page that reads none of `_visitor`, `_user` or the rest is the same for everyone, and can be cached like
  any page; revision's service worker can keep the last one, so a page seen once still opens offline. A page that reads
  them differs per caller: it's cached privately, never shared, and the service worker doesn't keep it at all, so the
  next person on a shared browser can't see it after a sign-out.
- **Validators:** a static file's ETag comes from the file, but a page's content comes from data, so its ETag comes from
  the answer's bytes, and checking that it's still current means running the page.
- **HEAD** runs the page and leaves out the body, as revision answers HEAD for any file.
- **Headers:** a page may set `content-type`, `cache-control` and `location`, and nothing else: never a cookie, and never
  one of the security headers revision sets. A content type other than HTML, for a feed or a sitemap, is allowed, and
  then revision adds no head to it.
- **Views** are counted under the pattern, `/articles/[slug]`, so a crawler trying made-up slugs can't fill the table.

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
- **The wasm build stays,** for the browser and wherever else Rust isn't the host, and gives the same answers as the
  native build: the language's spec examples run against both.

If phase 1 is to come before the rewrite, it would run on today's server with the wasm build. There, `sql()` and fetch
are asynchronous, so Rex would have to pause at a call to the host and resume with its answer, which it can't do yet.
That work would be thrown away with the rewrite, so it's better to land Rex in the new server.

## Checking, deploying and versions

- **On each save**, revision checks every changed `.rex` file against `revision.rexd`, and the agent prints the errors as
  it prints anything else. At a session's address, a file with errors answers 500 with its first error, until it's
  fixed. A session is where the agent wants to see it, and an older version that went on working would hide it.
- **On a push**, a file with errors stops the deploy, as a changed migration does, and the address keeps what it served.
  The same check runs however code reaches an address: a push to revision, a push to GitHub that revision fetches, or a
  publish through the site's edit API. So a deploy never serves code that didn't check.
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

1. **Rex actions,** without secrets or `http.fetch`: parameters, guards, `sql()` with names checked, `refuse()` and
   `fail()`, `-- @internal`, answers and failures as above, and GETs that only read. Useful at once for checks SQL is
   awkward at.
2. **Pages,** with `[name]` segments and their address rules, `layout()`, private caching and the header list. Pages only read, hold no secrets
   and reach nothing outside, so they're the lower-risk half, and the demo port needs them.
3. **Secrets, `http.fetch` and webhooks,** with the host list, test values away from main, and `// @raw`. Nearly all the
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
- **The type of an action's answer,** from the checker to revision, so an action whose last value isn't an object or a
  list of objects is an error on save.
- **The same answers from native and wasm:** run `docs/spec-by-example.md` against both builds.
- **Known checker gaps:** recent fixes closed several (narrowing through `s.id`, on the right of `and`, and after a
  guard that ends in `refuse()`; a string's `size`; an object with a field that may be missing passed as a map; branch
  merges). Expect more of that kind while Rex is pre-1.0.

## Open questions

- **When:** does phase 1 wait for revision's Rust server, or come first on today's server as a throwaway?
- **Shared code:** there's no `_middleware.rex` for actions, as hidden code that runs first breaks "read one file to know
  what it checks". If checks repeat too much, a later step could add an include by name, visible in the file that uses
  it.
