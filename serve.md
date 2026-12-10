---
title: rex-serve
description: An HTTP server where every route is a Rex file, with middleware, templates, a database, WebSocket channels and type checking on every save.
---

# rex-serve

An HTTP server where every route is a `.rex` file. Put handlers in a `routes/` folder and the folder is the site: middleware,
pages from Markdown and templates, a JSON API on a key-value database, and WebSocket channels. A `.rexd` domain file
describes everything the server gives a handler, so every route is type-checked when the server starts and again on every save.

It's Rex's largest host so far, and the place where the language was tested on a real app. A handler is a few lines of
guards and data, it can't reach anything the server doesn't bind for it, and the gas limit stops a runaway loop.

<p class="flux"><b>A prototype.</b> rex-serve lives in the Rex repository as <code>crates/rex-serve</code> and moves with the language.
The <a href="https://rex-serve-demo.vercel.app/">live demo</a> runs the example app below as a single serverless function on Vercel.</p>

## Routes are files

Each `.rex` file under `routes/` answers the URL of its path. A `[name]` in a file name captures that part of the path, and
any other file is served as it is.

```
routes/
  _middleware.rex            runs before every request
  _layouts/page.html         private: read by handlers, never served
  _content/article.md        private
  _ws/cursors.rex            transforms messages on the "cursors" channel
  index.rex                  GET /
  health.rex                 GET /health
  style.css                  GET /style.css, as a file
  api/
    _middleware.rex          runs before everything under /api
    articles.rex             /api/articles
    articles/[slug].rex      /api/articles/:slug, with params.slug
```

A name that starts with `_` is private. The server never serves it, but handlers can still read it with `fs.read`.

## A handler

A handler gets the request as variables (`method`, `path`, `headers`, `query`, `cookies`, `body` and `params`) and its result is the response:
an object or an array is sent as JSON, a string as it is, and `none` as an empty body. `res.status` and `res.headers` set
the rest. The request variables are read-only: assigning `body` is an error, not a new local, so a page builds its HTML
under another name. This is `routes/api/articles.rex` from the example app:

```rex
/* Article collection: GET list, POST create */
when method == "GET" do
  articles = db.list("article:")
  items = [ json.parse(a.value) for a in articles ]
  return { ok: true articles: [ { slug: a.slug title: a.title updated: a.updated } for a in items ] }
end

when method == "POST" do
  input = json.parse(body)

  unless input.slug and input.title and input.body do
    res.status = 422
    return { ok: false error: "slug_title_body_required" }
  end

  record = {
    slug: input.slug
    title: input.title
    body: input.body
    created: time.now()
    updated: time.now()
  }
  db.set(`article:${input.slug}`, json.stringify(record))
  res.status = 201
  return { ok: true slug: input.slug }
end

res.status = 405
{ ok: false error: "method_not_allowed" }
```

Existence does a lot of the work: a header, a query parameter or a database row that isn't there is `none`, so a guard is one
`unless`, and `query.limit or 100` keeps a real `0`. A dynamic route reads its segment from `params`:

```rex
/* routes/api/articles/[slug].rex */
record = db.get(`article:${params.slug}`)
unless record do
  res.status = 404
  return {ok: false, error: "not_found"}
end
{ok: true, article: json.parse(record)}
```

## Middleware

A `_middleware.rex` runs before every handler in its folder and the folders below it, the outermost first. A folder named
`[owner]` counts too: its middleware runs for the routes inside it. If a middleware returns, the request stops there.

A middleware's variables stay its own. What it hands on goes in `locals`, which the middleware and the handler after it
can read. It's plain data, declared in the domain like everything else, so `extern locals: {mut user: User | none}`
makes every handler that reads `locals.user` deal with `none`.

```rex
/* routes/api/_middleware.rex */
api-key = headers.authorization
unless api-key and db.get(`keys:${api-key}`) do
  res.status = 401
  return {ok: false, error: "invalid_api_key"}
end
locals.api-key = api-key
```

The example's root middleware sets a request ID and security headers on every response, static files included.

## Pages

A page is a handler that returns HTML. Read a template and some Markdown from a private folder, render the Markdown, and fill
in the template. The `html` tag escapes everything put into it unless it's marked with `html.raw`, so a value from the request
can't become markup.

```rex
res.headers.content-type = "text/html"
article = fs.read("routes/_content/sample-article.md")
title = query.title or "Notes"
page = html`<h1>${title}</h1>
<article>${html.raw(markdown.render(article or ""))}</article>`
template.render(fs.read("routes/_layouts/page.html") or "", {title: title, body: page})
```

Templates are mustache-style: `{{title}}` is escaped and `{{{body}}}` is not.

## Live channels

A browser that connects to `/__ws/<channel>` joins that channel, and every message sent there goes to everyone on it. If
`routes/_ws/<channel>.rex` exists, each message runs through it first: it gets the message as `event.data`, and what it
returns is sent instead. The example's live cursors flip each cursor upside down:

```rex
/* routes/_ws/cursors.rex */
msg = json.parse(event.data)
when msg.gone do return event.data end
y = msg.y
when msg.x and y do
  return json.stringify({id: msg.id, x: msg.x, y: 1 - y, color: msg.color, name: msg.name})
end
event.data
```

A handler can publish to a channel too, with `kv.publish(channel, message)`.

## Checked on every save

`rex-serve.rexd`, at the project's root, declares what the server binds: the request, what a handler may change in the
response, and every function. The server checks all the routes against it when it starts, and checks each file again when it
changes. Editors with the Rex extension complete from it.

```rexd
type HttpMethod = "GET" | "POST" | "PUT" | "DELETE" | "PATCH" | "OPTIONS" | "HEAD"

extern "M" method: HttpMethod
extern "H" headers: {*: str}
extern res: {
  mut status: int
  mut headers: {mut *: str}
}
extern locals: {mut *: some}

extern "Dg" db.get(key: str) -> str | none
extern "Ds" db.set(key: str, value: str) -> str
extern "Li" log.info(message: some)
```

`db.get` may find nothing, and the checker knows it:

```rex
log.info(db.get("motd"))
```

```errors
error: expected some for argument 'message' of log.info, got str | none
```

A quoted name, such as `"Dg"`, is the shortcode the compiler writes for it. A host's shortcodes start with a capital letter,
so none can be a built-in's: the domain is checked for that, and for types it doesn't declare.

The server watches `routes/`. A save recompiles the file, rebuilds the route table and checks it, and the server says what
changed on a WebSocket at `/__reload`, so a page with a few lines of script reloads itself. The example's layout has them.

```
INFO  type checking with rex-serve.rexd
INFO  type check: all clear
INFO  loaded 12 routes, 2 middlewares, 1 static files
INFO  listening on http://0.0.0.0:3000
```

A file with errors never runs. After a save, its last good version keeps running until it's fixed; a file that has never
checked answers 500 with its first error instead, and a channel's transform drops its messages. The rest of the site carries on.

## What a handler can use

| | |
|---|---|
| **Request** | `method`, `path`, `headers`, `query`, `cookies`, `body`, `params`, all read-only |
| **Response** | `res.status` (or `status`), `res.headers` |
| **From middleware** | `locals` |
| **JSON** | `json.parse`, `json.stringify` |
| **Database** | `db.get`, `db.set`, `db.del`, `db.list(prefix)`: a key-value store in SQLite, or Upstash Redis |
| **Channels** | `kv.publish(channel, message)`, plus an in-memory key-value store |
| **Files** | `fs.read`, `fs.glob`, `fs.meta`, kept inside the project |
| **Content** | `markdown.render`, `template.render` |
| **HTML** | the `html` tag, `html.raw`, `html.escape`, and `html.highlight` for Rex source |
| **Time** | `time.now()`, `time.uuid()` (UUIDv7) |
| **Crypto** | `crypto.hash`, `crypto.hmac`, `crypto.random` |
| **Logging** | `log.info`, `log.warning`, `log.error` |
| **Outside** | `http.fetch(url, options)`, and `secrets.*` from `REX_SECRET_*` environment variables |

Every request runs under a gas limit, a million steps by default.

## Configuration

`rex-serve.toml`, at the project's root, is optional:

```toml
[server]
host = "0.0.0.0"
port = 3000
gas_limit = 1_000_000

[routes]
dir = "routes"

[db]
path = "data.db"
```

## Try it

The [live demo](https://rex-serve-demo.vercel.app/) is the example app: a guided tour in six stops, plus live cursors, where each page
shows the Rex that made it. To run it yourself, from a clone of [the repository](https://github.com/creationix/rex):

```
cargo run -p rex-serve -- --dir examples/knowledge-base --port 4000
```

Then open <http://localhost:4000>. To see the source of any page, send the header `X-View-Source: 1`. The example's own
middleware adds that.

[Lessons from rex-serve](https://github.com/creationix/rex/blob/main/crates/rex-serve/REVIEW.md) is what building it taught
the language. Early `return`, template literals and tagged templates, and checking against a domain all came out of it.
