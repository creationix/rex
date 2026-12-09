---
title: Compare the formats
description: RX, Rex and the formats before them (Nibs, JSONito, N₂, D2, pathmap, dd-json and jot), side by side with JSON, MessagePack and CBOR, and which to use when.
---

# Compare the formats

RX and Rex are the latest of several formats by the same author for one problem: JSON-shaped data that is too big to parse
whole, too repetitive to send as it is, or too static to say what should happen. Each format tried an idea that the next
one kept or dropped. This page puts them side by side, with the well-known formats they compete with, and ends with
which to use when.

<p class="flux"><b>In flux.</b> Two formats here share the name RX, and they aren't compatible. RX is based on REXC,
Rex's compiled form, and has diverged from it as a data format: <code>@creationix/rx</code> on npm, and the viewer at rx.run, read
right to left, while the Rex compiler writes REXC left to right. They may be unified later; that isn't decided. This page names
them <b>RX (rx)</b> and <b>RX (Rex)</b>.</p>

## At a glance

| Format | Since | Text or binary | Data model | Read in place | Deduplication | Append | Implementations | Status |
|---|---|---|---|---|---|---|---|---|
| JSON | 2001 | text | JSON | no | no | no | everywhere | the baseline |
| MessagePack, CBOR | 2008, 2013 | binary | JSON, plus bytes | no | no | no | everywhere | mature standards |
| [Nibs](#nibs) | 2022 | binary, plus Tibs as text | JSON, plus bytes and more | yes: lengths, array index, hash trie | refs in a scope | v3 draft | JavaScript, LuaJIT | v2 stable; v3 a draft |
| [JSONito](#jsonito) | 2025 | text | JSON, plus Map keys | no | shared values, dictionaries | streams of documents | TypeScript | experiment |
| [N₂](#n2) | 2025 | binary | JSON, plus bytes | yes: read from the end, indexes | pointers, schemas, chains, dictionary | yes | TypeScript, LuaJIT | experiment |
| [pathmap](#pathmap) | 2025 | text (NDJSON) | a map from path to JSON | yes: backward byte offsets, bloom filter | shared path prefixes | no | TypeScript, Lua | experiment |
| [D2](#d2) | 2025 | text (JSONL) | JSON, with numbers as line pointers | partly: lines in chunk files | any value, shared schemas | yes | TypeScript | a sketch |
| [jot](#jot) | 2026 | text | JSON | no | a schema per table | no | TypeScript | experiment |
| [Rex and REXC](#rex) | 2026 | text | JSON superset, with code | yes: indexes, length prefixes | pointers, schemas, chains, refs | no | Rust, Node, LuaJIT, WebAssembly | active |
| [RX (rx)](#rx) | 2026 | text, plus RXB binary | JSON | yes: read from the end, sorted indexes | pointers, schemas, chains, refs | no | TypeScript | active, the one most use |
| [dd-json](#dd-json) | 2026 | text | JSON superset | no | `@` back-references | no | TypeScript | small and complete |

None of them needs a schema to read. "Read in place" means a reader can find one value without decoding the rest.

## One value in each

`[1, 2, 3]`, as each format's own documentation writes it:

| Format | `[1, 2, 3]` |
|---|---|
| JSON, Tibs, dd-json, jot | `[1,2,3]` |
| Nibs | `b3 02 04 06` (bytes) |
| N₂ | `(LST (NUM+1) (NUM+2) (NUM+3))` (its assembly) |
| JSONito | `[2.4.6.]` |
| RX (Rex) | `[2+4+6+]` |
| RX (rx) | `+6+4+2;6` |

Every number is doubled because these formats zigzag-encode integers, so that small negative numbers stay small too.
Read RX (rx) from the right: `;6` is an array whose contents take six bytes, then `+2`, `+4` and `+6`, last to first.

## The formats

### Nibs

[creationix/nibs](https://github.com/creationix/nibs) · 2022 · binary · npm `nibs`

A binary superset of JSON that is read in place, like Cap'n Proto without a schema. Every value starts with a "nibs pair":
four bits of type and a varint. Every container has a length prefix, so a reader can skip any value. An array can carry an
index for O(1) access, and a map a hash trie. `Ref` values with a `Scope` deduplicate. **Tibs** is its text form, a superset of
JSON's syntax with bytes, `inf` and `nan`, indexed containers and refs. A draft of Nibs v3, on the `v3-rx` branch, adds
append-only commits and reads of byte ranges over HTTP.

**Kept by later formats:** reading in place, indexes in the data, refs.

### JSONito

[creationix/jsonito](https://github.com/creationix/jsonito) · 2025 · text · npm `jsonito`

"JSON's little nephew": the JSON data model in about half the space, in characters chosen to sit inside a JSON string, a URL
or an HTTP header without escaping. Every value is a base-64 varint and a one-character tag, inside brackets with no commas.
Shared values are written once, before the root, and external dictionaries are supported.

**Kept by later formats:** the varint-then-tag shape, and printable text that embeds anywhere. RX (Rex) and REXC look much like it.

<a id="n2"></a>

### N₂

[creationix/n2](https://github.com/creationix/n2) · 2025 · binary

Nitrogen: instant access to huge data on plain storage. The server only serves byte ranges, such as S3 or a CDN, and the
client knows which bytes to ask for. Values are written body first and header last, so the root is at the end of the file.
Pointers, schema maps, string chains and indexed lists and maps are all extensions stacked on that. Append-only lists and
maps let a file be updated by adding to its end.

**Kept by later formats:** reading from the end, and the vocabulary RX uses: pointers, schemas, chains and indexes.

### pathmap

[creationix/pathmap](https://github.com/creationix/pathmap) · 2025 · text · [pathmap.vercel.app](https://pathmap.vercel.app)

A file format for huge maps from paths to JSON, such as redirects and routes. It is a prefix trie written as NDJSON, every
line valid JSON, with an optional bloom filter. The root is the last line, and backward byte offsets lead to the rest.

**Kept by later formats:** text that is read from the end, and shared prefixes for paths, which RX does with chains.

### D2

[creationix/d2](https://github.com/creationix/d2) · 2025 · text

A design for versioned datasets on a CDN. Each line of a JSONL file is a value. A number inside an array or object is a pointer
to another line, and an array that starts with a negative number is an object whose keys are on that line. The file only
grows, a version is the line number of its root, and fixed-size chunk files cache well.

**Kept by later formats:** the use case. Deployment manifests on a CDN are what RX is benchmarked on.

### jot

[creationix/jot](https://github.com/creationix/jot) · 2026 · text · npm `@creationix/jot`

JSON for language models: fewer tokens and still readable. Strings go unquoted where they can, nested keys fold, and an
array of similar objects becomes a table, `{{:id,name;1,Alice;2,Bob}}`. It is a side branch, aimed at prompts rather than at
storage.

<a id="rex"></a>

### Rex and REXC

[creationix/rex](https://github.com/creationix/rex) · 2026 · text

Rex is a language that is a superset of JSON, with guards, loops, comprehensions and templates. It compiles to REXC, one
printable string, and the data-only part of REXC is RX (Rex): RX is to REXC as JSON is to JavaScript. Values are read left
to right, `[varint][tag][body]`, with brackets around arrays and objects, forward pointers, chains and optional indexes. A
`.rexd` domain file declares what the host provides, for type checking and for short opcodes.

See [the language](/docs/language.md), [REXC](/docs/rexc-bytecode.md) and [RX (Rex)](/docs/rx-format.md).

<a id="rx"></a>

### RX (rx)

[creationix/rx](https://github.com/creationix/rx) · 2026 · text · npm `@creationix/rx`

Based on REXC's data part, then optimized as a data format on its own. "No-SQL SQLite": encode JSON-shaped data once, then read it in place through a read-only Proxy that behaves like plain
objects, with no parse and almost no allocation. Values are read right to left, `[body][tag][varint]`. The encoder finds
repeated values, shared object shapes and common string prefixes on its own, and adds sorted indexes to large containers.
On a real 92 MB deployment manifest, RX is 5.1 MB, and looking up one route takes 0.003 ms against 69 ms to parse the JSON.
RXB is a binary sibling with the same design. [rx.run](https://rx.run/) is its viewer.

This is the RX most people use today.

### dd-json

[creationix/ddj](https://github.com/creationix/ddj) · 2026 · text · npm `dd-json`

Deduplicated JSON: JSON plus one thing, `@` back-references in base 36. The encoder and the decoder number values in the same
order as they go, so there is no table to send and no offsets to compute, and it streams in a single pass.

`{"name":"Alice","friends":[{"name":"Bob"},{"name":"Alice"}]}` becomes `{"name":"Alice","friends":[{@0:"Bob"},{@0:@1}]}`.

**Its place:** RX's deduplication, for when the data must stay JSON-shaped and be read top to bottom.

## How they relate

Dates are from each repository. Which idea came from where is read from the formats themselves, not from citations.

1. **2010 to 2019, codecs for other people's formats:** [msgpack-js](https://github.com/creationix/msgpack-js),
   [jsonparse](https://github.com/creationix/jsonparse) (a streaming JSON parser), msgpack-js-browser, msgpack-es and
   luajit-cbor.
2. **2022, Nibs and Tibs:** binary, read in place, with indexes and refs, and a JSON-like text form.
3. **2025, JSONito:** printable text, a varint then a tag.
4. **2025, N₂:** Nibs rebuilt to be read from the end, with pointers, schemas, chains and appends. Its test fixtures are Tibs.
5. **2025, pathmap and D2:** text formats for route tables and manifests on a CDN. The [s2](https://github.com/creationix/s2)
   repository benchmarks them beside N₂, with a `t2` that writes N₂ in 6-bit bytes, "so that it can be encoded in base64 natively".
6. **2026, Rex:** a language whose compiled form is printable text.
7. **March 2026, RX moves to its own repository:** N₂'s read-from-the-end design in base-64 text, published as `@creationix/rx`.
   The same month, Rex's own encoding turns to read left to right, with brackets, much like JSONito.
8. **April 2026, dd-json:** deduplication alone, kept as JSON.
9. **Since then:** RX keeps being tuned as a data format, apart from REXC. An `rx-1.0` branch tries one RX shared with REXC, but
   whether the two are unified isn't decided. Nibs v3 is drafted on a branch named `v3-rx`.

## Which to use

- **Small documents, or files people edit:** JSON. Parsing it is already cheap, and everyone can read it.
- **Data that needs to decide something,** such as rules, routes, access control or a request handler that is stored and
  changed without a deploy: **Rex**, compiled to REXC.
- **Large documents that are written once and read sparsely,** such as build manifests, route tables and datasets for the edge
  or the browser, from JavaScript today: **RX (rx)**, `@creationix/rx`.
- **JSON that is smaller and still JSON-shaped,** read in one pass: **dd-json**.
- **Bytes on the wire between programs:** MessagePack or CBOR, which are mature and in every language. Compressing with gzip or
  zstd will also beat RX on transfer size.
- **Gigabytes on static storage, read by byte range:** N₂ shows how, but it is an experiment.
- **Data that is a table, or has a fixed schema:** SQLite or Protocol Buffers, not any of these.
- **JSON in a prompt for a language model:** jot.
