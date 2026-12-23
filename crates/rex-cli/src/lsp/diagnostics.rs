use lsp_types::{Diagnostic, DiagnosticSeverity, Range};
use rex_core::typecheck::{self, DiagnosticKind, DomainSchema};

use super::position::offset_to_position;

/// Diagnostics for a `.rexd` domain: parse errors and unknown type names.
pub fn compute_rexd_diagnostics(source: &str) -> Vec<Diagnostic> {
    typecheck::check_rexd(source)
        .into_iter()
        .map(|d| Diagnostic {
            range: span_to_range(source, d.span.start, d.span.end),
            severity: Some(match d.kind {
                DiagnosticKind::Error => DiagnosticSeverity::ERROR,
                DiagnosticKind::Warning => DiagnosticSeverity::WARNING,
            }),
            source: Some("rex".to_string()),
            message: d.message,
            ..Default::default()
        })
        .collect()
}

/// Run parse + typecheck and return both LSP diagnostics and a span→type map.
pub fn compute_diagnostics_with_types(
    source: &str,
    schema: &DomainSchema,
) -> (
    Vec<Diagnostic>,
    Vec<(std::ops::Range<usize>, typecheck::Type)>,
    std::collections::HashMap<String, typecheck::FunctionSig>,
    std::collections::HashMap<String, typecheck::Type>,
) {
    let mut diagnostics = Vec::new();

    // The type checker reports parse errors first.
    let (type_diags, span_types, inline_fns, inline_aliases) = typecheck::check_source_with_types(source, schema);
    for d in &type_diags {
        let severity = match d.kind {
            DiagnosticKind::Error => DiagnosticSeverity::ERROR,
            DiagnosticKind::Warning => DiagnosticSeverity::WARNING,
        };
        diagnostics.push(Diagnostic {
            range: span_to_range(source, d.span.start, d.span.end),
            severity: Some(severity),
            source: Some("rex".to_string()),
            message: d.message.clone(),
            ..Default::default()
        });
    }

    (diagnostics, span_types, inline_fns, inline_aliases)
}

/// Convert byte offsets to an LSP Range (0-indexed line/col).
fn span_to_range(source: &str, start: usize, end: usize) -> Range {
    Range {
        start: offset_to_position(source, start),
        end: offset_to_position(source, end),
    }
}
