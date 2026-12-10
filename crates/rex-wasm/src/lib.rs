use wasm_bindgen::prelude::*;

/// Parse + typecheck a Rex source string and return diagnostics as a JS array.
/// Each element: `{ message: string, start: number, end: number, severity: "error" | "warning" }`.
/// Pass an empty string for `rexd_source` to skip type checking.
#[wasm_bindgen]
pub fn check(source: &str, rexd_source: &str) -> Result<JsValue, JsValue> {
    let mut diagnostics: Vec<DiagnosticJs> = Vec::new();

    if rexd_source.is_empty() {
        // No domain: parse errors only
        let tokens = rex_core::lexer::lex(source);
        let (_, parse_errors) = rex_core::parser::parse(source, &tokens);
        diagnostics.extend(parse_errors.into_iter().map(|e| DiagnosticJs {
            message: e.message,
            start: e.span.start,
            end: e.span.end,
            severity: "error".to_string(),
        }));
    } else {
        // The type checker reports parse errors first
        let schema = rex_core::typecheck::parse_rexd(rexd_source);
        let type_diags = rex_core::typecheck::check_source(source, &schema);
        for d in type_diags {
            diagnostics.push(DiagnosticJs {
                message: d.message,
                start: d.span.start,
                end: d.span.end,
                severity: match d.kind {
                    rex_core::typecheck::DiagnosticKind::Error => "error".to_string(),
                    rex_core::typecheck::DiagnosticKind::Warning => "warning".to_string(),
                },
            });
        }
    }

    serde_wasm_bindgen::to_value(&diagnostics).map_err(|e| JsValue::from_str(&e.to_string()))
}

/// Compile a Rex source string to REXC bytecode. Throws `line:col: message` if it doesn't parse.
/// Pass an empty string for `rexd_source` to compile without domain-aware rewriting.
#[wasm_bindgen]
pub fn compile(source: &str, rexd_source: &str) -> Result<String, JsValue> {
    try_compile(source, rexd_source).map_err(|message| JsValue::from_str(&message))
}

/// The bytecode, or the first parse error as `line:col: message`.
fn try_compile(source: &str, rexd_source: &str) -> Result<String, String> {
    let compiled = if rexd_source.is_empty() {
        rex_core::try_compile(source)
    } else {
        rex_core::try_compile_with_domain(source, rexd_source)
    };
    compiled.map_err(|errors| {
        let e = &errors[0];
        let before = &source[..e.span.start.min(source.len())];
        let line = before.matches('\n').count() + 1;
        let col = before.rsplit('\n').next().map_or(0, |l| l.chars().count()) + 1;
        format!("{line}:{col}: {}", e.message)
    })
}

/// Parse a Rex source string and return the AST as a JSON string.
#[wasm_bindgen]
pub fn parse(source: &str) -> Result<JsValue, JsValue> {
    let tokens = rex_core::lexer::lex(source);
    let (green, errors) = rex_core::parser::parse(source, &tokens);
    let root = rex_core::syntax::SyntaxNode::new_root(green);
    let value = rex_core::lower::lower(&root);

    let result = ParseResult {
        ast: format!("{value:?}"),
        errors: errors
            .iter()
            .map(|e| DiagnosticJs {
                message: e.message.clone(),
                start: e.span.start,
                end: e.span.end,
                severity: "error".to_string(),
            })
            .collect(),
    };

    serde_wasm_bindgen::to_value(&result).map_err(|e| JsValue::from_str(&e.to_string()))
}

/// Compile and run a Rex source string, as `rex run` does. In JavaScript it's `run`.
/// Returns `{ bytecode, value, gas }` on success, where `value` is the result written as `rex run`
/// prints it, or `{ bytecode, error }` when the program fails.
/// Pass an empty string for `rexd_source` to run without a domain, and 0 for `gas` for no limit.
#[wasm_bindgen(js_name = "run")]
pub fn eval(source: &str, rexd_source: &str, gas: u64) -> Result<JsValue, JsValue> {
    let bytecode = match try_compile(source, rexd_source) {
        Ok(bytecode) => bytecode,
        Err(error) => {
            let result = EvalResult { bytecode: String::new(), value: None, gas: None, error: Some(error) };
            return serde_wasm_bindgen::to_value(&result).map_err(|e| JsValue::from_str(&e.to_string()));
        }
    };
    let mut ctx = rex_core::interpret::Context::default();
    ctx.gas_limit = gas;
    let result = match rex_core::interpret::run(&bytecode, ctx) {
        Ok(run) => {
            let mut value = String::new();
            write_value(&mut value, run.value, &run.heap);
            EvalResult { bytecode: bytecode.clone(), value: Some(value), gas: Some(run.gas), error: None }
        }
        Err(e) => EvalResult { bytecode: bytecode.clone(), value: None, gas: None, error: Some(e.to_string()) },
    };
    serde_wasm_bindgen::to_value(&result).map_err(|e| JsValue::from_str(&e.to_string()))
}

/// A runtime value, written as `rex run` prints it (crates/rex-cli/src/main.rs, `write_value`), without colour.
fn write_value(out: &mut String, value: rex_core::heap::Value, heap: &rex_core::heap::Heap) {
    use rex_core::heap::FloatValue;
    use std::fmt::Write;

    if value.is_none() { out.push_str("none"); return; }
    if value.is_null() { out.push_str("null"); return; }
    if let Some(b) = value.as_bool() { let _ = write!(out, "{b}"); return; }
    if let Some(n) = value.as_i64() { let _ = write!(out, "{n}"); return; }
    if let Some(id) = value.float_id() {
        match &heap.floats[id as usize] {
            FloatValue::Float(n) => { let _ = write!(out, "{n}"); }
            FloatValue::Decimal { sig, exp } => { let _ = write!(out, "{sig}e{exp}"); }
            FloatValue::Blob(blob_id) => { let _ = write!(out, "<blob {} bytes>", heap.blobs[*blob_id].len()); }
        }
        return;
    }
    if let Some(s) = value.as_str(heap) { let _ = write!(out, "{s:?}"); return; }
    if value.is_array() {
        let items = heap.array_items(value);
        if items.is_empty() { out.push_str("[]"); return; }
        out.push_str("[ ");
        for (i, &item) in items.iter().enumerate() {
            if i > 0 { out.push_str(", "); }
            write_value(out, item, heap);
        }
        out.push_str(" ]");
        return;
    }
    if value.is_object() {
        let pairs = heap.object_pairs(value);
        if pairs.is_empty() { out.push_str("{}"); return; }
        out.push_str("{ ");
        for (i, &(k, v)) in pairs.iter().enumerate() {
            if i > 0 { out.push(' '); }
            let _ = write!(out, "{}: ", heap.resolve_str(k));
            write_value(out, v, heap);
        }
        out.push_str(" }");
        return;
    }
    if let Some(idx) = value.host_id() { let _ = write!(out, "<host:{idx}>"); return; }
    let _ = write!(out, "{value:?}");
}

#[derive(serde::Serialize)]
struct EvalResult {
    bytecode: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    value: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    gas: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

#[derive(serde::Serialize)]
struct DiagnosticJs {
    message: String,
    start: usize,
    end: usize,
    severity: String,
}

#[derive(serde::Serialize)]
struct ParseResult {
    ast: String,
    errors: Vec<DiagnosticJs>,
}
