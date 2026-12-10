# Rex Type System

Rex types are inferred — no annotations required. The type checker reads declarations from `.rexd` domain files and infers everything else from literals, operators, and control flow. Types exist purely for tooling (editor diagnostics, completions, hover). The compiler and interpreter are untyped.

---

## Types

### Scalars

| Type | Description |
|------|-------------|
| `int` | `42`, `-1`, `0` |
| `num` | Any numeric — integer or decimal (`3.14`, `1e10`) |
| `bool` | `true` or `false` |
| `str` | `"hello"`, `'world'` |
| `null` | The null value |
| `none` | Absence — missing keys, failed lookups, deletion results |
| `"GET"` | Literal string type — only this exact value |

### Containers

| Type | Description |
|------|-------------|
| `[T]` | Array of `T` |
| `{key: T, ...}` | Object with known fields |
| `{*: T}` | Map — any string key, lookup returns `T \| none` |
| `{key: T, *: U}` | Known fields + wildcard fallback (`U \| none` for unknown keys) |

All three object forms are one internal type with optional wildcard. `{key: T}` has no wildcard (unknown keys error). `{*: T}` has no fields.

### Combinators

| Type | Description |
|------|-------------|
| `T \| U` | Union — value is `T` or `U` (narrow before use) |
| `T & U` | Intersection — value satisfies both `T` and `U` |
| `some` | Opaque defined value — must narrow before operations |
| `none` | No value — navigation on `none` produces `none` |
| `unknown` | Alias for `some \| none` |
| `never` | Unreachable — function doesn't return |
| `Name` | Reference to a `type` alias |

#### `some`, `none`, `unknown`

- **`some`** — a value exists but type is opaque. Navigation produces `some | none`. Must narrow with type predicates before arithmetic/concatenation.
- **`none`** — absence. Navigation on `none` produces `none` (no error).
- **`unknown`** — `some | none`. Might or might not exist.

```rex
extern config: some
config.timeout         // some | none

when isNumber(config.timeout) do
  config.timeout + 1   // valid — narrowed to num
end
```

#### Intersection types (`&`)

A value satisfying multiple interfaces simultaneously. Useful for host proxy values:

```rex
type HeaderValue = str & [str]
extern headers: {*: HeaderValue}

headers.host + "/path"       // valid — string operations
for v in headers.accept do   // valid — array operations
  v
end
```

Unlike unions, intersections don't require narrowing.

### Assignability

| From | To | Why |
|---|---|---|
| `int` | `num` | Subtype |
| `"GET"` | `str` | A literal string is a `str` |
| any non-`none` | `some` | Any defined value |
| any type | `unknown` | `some \| none` |
| `never` | any type | Bottom type |
| `T` | `T \| U` | Member of union |

Transitive: `int` assigns to `num`, `num` to `some`, so `int` to `some`.

---

## Declarations

Two keywords: `type` and `extern`. Valid in `.rex` and `.rexd` files.

### `type` — named type alias

```rex
type Headers = {*: str & [str]}
type HttpMethod = "GET" | "POST" | "PUT" | "DELETE"
```

### `extern` — host-provided binding

```rex
extern req: {method: HttpMethod, path: str, headers: Headers}
extern config: unknown
extern secrets: {*: str}
```

### `mut` — mutability

Everything is read-only by default. `mut` controls writes:

```rex
extern res: {
  mut status: int            // field is writable
  mut headers: {mut *: str}  // field + map entries writable
  body: str                  // read-only
}
extern mut status: int       // binding is reassignable
```

| Syntax | Meaning |
|---|---|
| `extern name: T` | Read-only binding and fields |
| `extern mut name: T` | Binding is reassignable |
| `mut field: T` | Field is writable |
| `{mut *: T}` | Map entries are writable |

A write to anything read-only is an error, by property or by name. Assigning a read-only
extern doesn't make a local variable of the same name: pick another name for the local.
A value written to something writable must fit its declared type.

```rex
status = 404           // fine: `extern mut status: int`
res.status = "ok"      // error: type str is not assignable to int, the type of 'res.status'
res.body = ""          // error: cannot assign to read-only property 'body' on 'res'
body = "<h1>Hi</h1>"   // error, if `extern body: str`: cannot assign to 'body': it's a read-only extern
page = "<h1>Hi</h1>"   // fine: a local
```

A domain is checked too: a type name that is neither built in (`str`, `int`, `num`, `bool`, `blob`,
`some`, `unknown`, `never`) nor declared with `type` is an error.

### Function signatures

```rex
extern json.parse(text: str) -> some
extern json.stringify(value: some) -> str
extern log.info(message: some)
extern res.redirect(url: str, status: int) -> never
```

Return type follows `->`. No `->` means returns `none`.

### `.rexd` files

A `.rexd` file is a `.rex` file containing only declarations. The type checker searches upward from the source file to find `*.rexd` files and loads them as the project-wide type environment.

### Documentation comments

`//` comments above a declaration become hover documentation:

```rex
// Client IP from the socket or X-Forwarded-For header
extern ip: str
```

---

## Inference

The type checker walks the program top-to-bottom, inferring a type for every expression.

### Literals

| Expression | Type |
|---|---|
| `42` | `int` |
| `3.14` | `num` |
| `"hello"` | `str` |
| `true` | `bool` |
| `null` | `null` |
| `none` | `none` |
| `[1, 2, 3]` | `[int]` |
| `{a: 1, b: "x"}` | `{a: int, b: str}` |

### Variables

```rex
x = 42                                    // x: int
lookup: {*: int} = {a: 1, b: 2}      // explicit type annotation
```

Type annotations use `name: Type = value`. The value must be assignable to the declared type. Without an annotation, the type is inferred from the value.

### Operators

**Arithmetic** — `+` is strict. `str + num` is a type error. Use template literals for coercion.

| Expression | Type |
|---|---|
| `int + int` | `int` |
| `num + num` | `num` |
| `str + str` | `str` |
| `num + str` | error |
| `some + T` | error (narrow first) |

**Comparison** — returns `typeof(lhs) | none`:

```rex
x > 10       // num | none
x == "GET"   // typeof(x) | none
```

**Logical** — existence-based, `and` binds tighter than `or`:

| Expression | Type |
|---|---|
| `a or b` | `typeof(a) \| typeof(b)` |
| `a and b` | `typeof(b) \| none` |

### String coercion

Only in template literals. The `+` operator does not coerce.

```rex
`count: ${x}`     // valid — any type coerced to string
"count: " + x     // error if x is not string
```

### Property access

```rex
req.method         // HttpMethod (known field)
req.headers.host   // str & [str] | none (map lookup)
point.z            // warning: unknown property 'z'. Did you mean 'x'?
```

Navigation on `none` produces `none` (no error). Navigation on `some` produces `some | none`.

### Control flow

```rex
when cond do body end          // typeof(body) | none
when cond do a else b end      // typeof(a) | typeof(b)
return expr                    // never
for x in items do body end     // typeof(body) | none
[x * 2 for x in items]        // [typeof(x * 2)]
```

---

## Narrowing

Type narrowing refines a variable's type inside a branch.

### Existence

```rex
when name do
  // name: none removed from type
end
```

### Type predicates

```rex
when isNumber(value) do
  value + 1    // value: num
end
```

### Comparison

```rex
when method == "GET" do
  // method: "GET"
end
```

### `and` chains

```rex
when input and input.slug do
  // input: defined, input.slug: defined
end
```

### Flow-sensitive

After `unless cond do return end`, subsequent code knows `cond` is true:

```rex
unless auth do
  return {error: "unauthorized"}
end
// auth is defined here
```

---

## Diagnostics

### Errors

| Check | Example | Message |
|---|---|---|
| Type mismatch | `"hello" - 1` | Cannot subtract from string |
| Wrong arg type | `json.parse(42)` | expected str for argument 'text' of json.parse, got int |
| Wrong arg count | `json.parse(a, b)` | Expects 1 argument, got 2 |
| Assign to read-only | `req.method = "POST"` | Cannot assign to read-only property |

### Warnings

| Check | Example | Message |
|---|---|---|
| Unknown property | `req.headrs` | Did you mean 'headers'? |
| Unused variable | `x = 1` (never read) | Variable 'x' is assigned but never used |

### Not checked

- Arithmetic overflow
- Array bounds
- Exhaustiveness of unions

No `any` escape hatch. `some` must be narrowed.
