use rowan::GreenNodeBuilder;

use crate::lexer::Token;
use crate::syntax::SyntaxKind;

/// A parse error with a byte-offset span and message.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParseError {
    pub span: std::ops::Range<usize>,
    pub message: String,
}

/// Parse a Rex source string (already lexed) into a rowan green tree.
///
/// Returns the root `GreenNode` and any parse errors. The tree is always
/// produced — even when the source is invalid — so downstream can still
/// provide diagnostics, completions, etc.
pub fn parse(source: &str, tokens: &[Token]) -> (rowan::GreenNode, Vec<ParseError>) {
    let mut cache = rowan::NodeCache::default();
    parse_with_cache(source, tokens, &mut cache)
}

/// Parse with an externally-owned [`rowan::NodeCache`] for deduplication.
///
/// Reusing a cache across parses lets rowan share identical tokens and
/// small nodes (e.g. repeated keywords, punctuation, common subtrees),
/// reducing allocation pressure. Useful for LSP incremental re-parsing
/// or batch-parsing multiple files.
pub fn parse_with_cache(
    source: &str,
    tokens: &[Token],
    cache: &mut rowan::NodeCache,
) -> (rowan::GreenNode, Vec<ParseError>) {
    let mut p = Parser::new(source, tokens, cache);
    p.parse_program();
    let (green, mut errors) = p.finish();
    check_assignment_targets(&crate::syntax::SyntaxNode::new_root(green.clone()), &mut errors);
    // One error per position: the first reported there is the most specific.
    errors.sort_by_key(|e| e.span.start);
    errors.dedup_by_key(|e| e.span.start);
    (green, errors)
}

/// Only a name or a property (`x`, `a.b`, `a.(k)`) can be assigned to. Any
/// expression parses on the left of `=`, so this is checked on the finished
/// tree. Declarations are left alone: `extern` and `type` use the same node
/// for `name: Type`.
fn check_assignment_targets(root: &crate::syntax::SyntaxNode, errors: &mut Vec<ParseError>) {
    use crate::syntax::SyntaxNode;
    for node in root.descendants().filter(|n| n.kind() == SyntaxKind::AssignExpr) {
        if node.ancestors().any(|a| matches!(a.kind(), SyntaxKind::ExternDecl | SyntaxKind::TypeDecl)) {
            continue;
        }
        let Some(target) = node.children_with_tokens().find(|c| !c.kind().is_trivia()) else { continue };
        if matches!(target.kind(), SyntaxKind::Ident | SyntaxKind::NavExpr) { continue; }
        let range = target.text_range();
        let text = target.to_string();
        let text = text.trim();
        // `snippet-1` is `snippet - 1`: a hyphen in a name must be followed by a letter.
        let hyphen_digit = target.as_node().is_some_and(|n: &SyntaxNode| {
            n.kind() == SyntaxKind::BinaryExpr
                && n.children_with_tokens().any(|c| c.kind() == SyntaxKind::Minus)
                && text.split('-').last().is_some_and(|t| t.starts_with(|c: char| c.is_ascii_digit()))
                && !text.contains(' ')
        });
        let message = if hyphen_digit {
            format!("cannot assign to `{text}`, which is a subtraction: in a name, a hyphen must be followed by a letter")
        } else {
            format!("cannot assign to `{text}`: only a name or a property can be assigned")
        };
        errors.push(ParseError { span: range.start().into()..range.end().into(), message });
    }
}

// ── Binding powers for Pratt parsing ────────────────────────────────────

/// Returns `(left_bp, right_bp)` for infix operators, or `None` if the
/// token is not an infix operator.
fn infix_binding_power(kind: SyntaxKind) -> Option<(u8, u8)> {
    // Left-associative: left_bp < right_bp
    // Right-associative: left_bp > right_bp
    let bp = match kind {
        // Logical existence
        SyntaxKind::KwOr => (1, 2),
        SyntaxKind::KwAnd => (3, 4),
        // Bitwise
        SyntaxKind::Pipe => (5, 6),
        SyntaxKind::Caret => (7, 8),
        SyntaxKind::Amp => (9, 10),
        // Comparison
        SyntaxKind::EqEq
        | SyntaxKind::BangEq
        | SyntaxKind::Gt
        | SyntaxKind::GtEq
        | SyntaxKind::Lt
        | SyntaxKind::LtEq => (11, 12),
        // Range
        SyntaxKind::DotDot => (13, 14),
        // Additive
        SyntaxKind::Plus | SyntaxKind::Minus => (15, 16),
        // Multiplicative
        SyntaxKind::Star | SyntaxKind::Slash | SyntaxKind::Percent => (17, 18),
        _ => return None,
    };
    Some(bp)
}

/// Returns the right binding power for prefix operators, or `None`.
fn prefix_binding_power(kind: SyntaxKind) -> Option<u8> {
    match kind {
        SyntaxKind::Minus | SyntaxKind::Tilde | SyntaxKind::KwDelete => {
            Some(17)
        }
        _ => None,
    }
}

/// A token kind as an error message names it.
fn describe(kind: SyntaxKind) -> String {
    let text = match kind {
        SyntaxKind::LParen => "(", SyntaxKind::RParen => ")",
        SyntaxKind::LBracket => "[", SyntaxKind::RBracket => "]",
        SyntaxKind::LBrace => "{", SyntaxKind::RBrace => "}",
        SyntaxKind::Colon => ":", SyntaxKind::Comma => ",", SyntaxKind::Eq => "=",
        SyntaxKind::Arrow => "->", SyntaxKind::Dot => ".",
        SyntaxKind::KwDo => "do", SyntaxKind::KwEnd => "end", SyntaxKind::KwIn => "in",
        SyntaxKind::KwOf => "of", SyntaxKind::KwElse => "else",
        SyntaxKind::Ident => return "a name".to_string(),
        other => return format!("{other:?}"),
    };
    format!("`{text}`")
}

fn is_assign_op(kind: SyntaxKind) -> bool {
    matches!(
        kind,
        SyntaxKind::ColonEq
            | SyntaxKind::Eq
            | SyntaxKind::PlusEq
            | SyntaxKind::MinusEq
            | SyntaxKind::StarEq
            | SyntaxKind::SlashEq
            | SyntaxKind::PercentEq
            | SyntaxKind::AmpEq
            | SyntaxKind::PipeEq
            | SyntaxKind::CaretEq
    )
}


// ── Parser ──────────────────────────────────────────────────────────────

struct Parser<'s, 'c> {
    source: &'s str,
    tokens: &'s [Token],
    pos: usize,
    builder: GreenNodeBuilder<'c>,
    errors: Vec<ParseError>,
    /// Inside an `extern` declaration, where a parameter list may end in `...name: Type`.
    in_extern: bool,
}

impl<'s, 'c> Parser<'s, 'c> {
    fn new(
        source: &'s str,
        tokens: &'s [Token],
        cache: &'c mut rowan::NodeCache,
    ) -> Self {
        Self {
            source,
            tokens,
            pos: 0,
            builder: GreenNodeBuilder::with_cache(cache),
            errors: Vec::new(),
            in_extern: false,
        }
    }

    fn finish(self) -> (rowan::GreenNode, Vec<ParseError>) {
        (self.builder.finish(), self.errors)
    }

    // ── Low-level helpers ───────────────────────────────────────────

    /// Current token kind (skipping trivia for lookahead).
    fn current(&self) -> SyntaxKind {
        self.nth(0)
    }

    /// Lookahead by `n` non-trivia tokens.
    fn nth(&self, n: usize) -> SyntaxKind {
        let mut pos = self.pos;
        let mut seen = 0;
        while pos < self.tokens.len() {
            let kind = SyntaxKind::from(self.tokens[pos].kind);
            if !kind.is_trivia() {
                if seen == n {
                    return kind;
                }
                seen += 1;
            }
            pos += 1;
        }
        // Past end → treat as an error sentinel
        SyntaxKind::Error
    }

    /// Eat the next raw token (including trivia) and add it as a leaf.
    fn bump_raw(&mut self) {
        if self.pos >= self.tokens.len() {
            return;
        }
        let tok = &self.tokens[self.pos];
        let kind = SyntaxKind::from(tok.kind);
        let text = &self.source[tok.span.clone()];
        self.builder
            .token(rowan::SyntaxKind(kind as u16), text);
        self.pos += 1;
    }

    /// Consume and attach all leading trivia (whitespace/comments) to the
    /// tree at the current position.
    fn eat_trivia(&mut self) {
        while self.pos < self.tokens.len() {
            let kind = SyntaxKind::from(self.tokens[self.pos].kind);
            if !kind.is_trivia() {
                break;
            }
            self.bump_raw();
        }
    }

    /// Bump the next non-trivia token, attaching any preceding trivia first.
    fn bump(&mut self) {
        self.eat_trivia();
        self.bump_raw();
    }

    /// If the current non-trivia token matches `kind`, bump and return true.
    fn eat(&mut self, kind: SyntaxKind) -> bool {
        if self.current() == kind {
            self.bump();
            true
        } else {
            false
        }
    }

    /// Expect a specific token, emitting an error if not found.
    fn expect(&mut self, kind: SyntaxKind) {
        if !self.eat(kind) {
            let span = self.current_span();
            self.errors.push(ParseError {
                span,
                message: format!("expected {}, found {}", describe(kind), self.found().replace("end of input", "the end of the input")),
            });
        }
    }

    fn current_span(&self) -> std::ops::Range<usize> {
        if self.pos < self.tokens.len() {
            self.tokens[self.pos].span.clone()
        } else if let Some(last) = self.tokens.last() {
            last.span.end..last.span.end
        } else {
            0..0
        }
    }

    fn at_end(&self) -> bool {
        // True when no non-trivia tokens remain. Not `current() == Error`: a
        // character the lexer can't read is an Error token too, and treating
        // it as the end silently dropped the rest of the program.
        !self.tokens[self.pos.min(self.tokens.len())..]
            .iter()
            .any(|t| !SyntaxKind::from(t.kind).is_trivia())
    }

    /// Start a new composite node.
    fn start_node(&mut self, kind: SyntaxKind) {
        self.eat_trivia();
        self.builder
            .start_node(rowan::SyntaxKind(kind as u16));
    }

    /// Wrap already-emitted children by retroactively starting a node
    /// before the most recent checkpoint.
    fn start_node_at(&mut self, checkpoint: rowan::Checkpoint, kind: SyntaxKind) {
        self.builder
            .start_node_at(checkpoint, rowan::SyntaxKind(kind as u16));
    }

    fn finish_node(&mut self) {
        self.builder.finish_node();
    }

    fn checkpoint(&mut self) -> rowan::Checkpoint {
        self.eat_trivia();
        self.builder.checkpoint()
    }

    // ── Grammar rules ───────────────────────────────────────────────

    fn parse_program(&mut self) {
        self.builder
            .start_node(rowan::SyntaxKind(SyntaxKind::Root as u16));
        self.parse_expr_list(&[]);
        self.eat_trivia();
        self.finish_node();
    }

    /// Parse a single expression. If semicolons follow, wraps in a CompoundExpr.
    fn parse_expr(&mut self) {
        let cp = self.checkpoint();
        self.parse_assign_expr();

        if self.current() == SyntaxKind::Semicolon {
            self.start_node_at(cp, SyntaxKind::CompoundExpr);
            while self.current() == SyntaxKind::Semicolon {
                self.bump(); // ;
                if self.at_end() { break; }
                // Don't consume the next expr if it starts with a stop token
                // (the caller will handle that)
                self.parse_assign_expr();
            }
            self.finish_node();
        }
    }

    /// Parse zero or more expressions until a stop token.
    /// Newlines are whitespace — expressions are just parsed sequentially.
    fn parse_expr_list(&mut self, stop: &[SyntaxKind]) {
        while !self.at_end() && !stop.contains(&self.current()) {
            let before = self.pos;
            self.parse_expr();
            self.ensure_progress(before);
        }
    }

    fn parse_assign_expr(&mut self) {
        let cp = self.checkpoint();
        self.parse_pratt_expr(0);

        if self.current() == SyntaxKind::Colon {
            // Type-annotated assignment: name: Type = value
            self.start_node_at(cp, SyntaxKind::AssignExpr);
            self.bump(); // :
            self.parse_type_expr(); // type annotation
            if self.eat(SyntaxKind::Eq) {
                self.parse_assign_expr(); // value (right-assoc)
            }
            // If no `=` follows, this is a bare type annotation (e.g., function args)
            self.finish_node();
        } else if is_assign_op(self.current()) {
            self.start_node_at(cp, SyntaxKind::AssignExpr);
            self.bump(); // operator
            self.parse_assign_expr(); // right-assoc
            self.finish_node();
        }
    }

    /// Pratt expression parser — handles all precedence levels from
    /// logical existence (and/or/nor) through multiplicative (*/ %).
    fn parse_pratt_expr(&mut self, min_bp: u8) {
        let cp = self.checkpoint();

        // Prefix
        if let Some(r_bp) = prefix_binding_power(self.current()) {
            self.start_node_at(cp, SyntaxKind::UnaryExpr);
            self.bump(); // operator
            self.parse_pratt_expr(r_bp);
            self.finish_node();
        } else {
            self.parse_postfix_expr();
        }

        // Infix loop
        loop {
            let op = self.current();
            if let Some((l_bp, r_bp)) = infix_binding_power(op) {
                if l_bp < min_bp {
                    break;
                }
                let node_kind = if op == SyntaxKind::DotDot {
                    SyntaxKind::RangeExpr
                } else {
                    SyntaxKind::BinaryExpr
                };
                self.start_node_at(cp, node_kind);
                self.bump(); // operator
                self.parse_pratt_expr(r_bp);
                self.finish_node();
            } else {
                break;
            }
        }
    }

    fn parse_postfix_expr(&mut self) {
        let cp = self.checkpoint();
        self.parse_primary_expr();

        loop {
            match self.current() {
                // Static navigation: .key or .digits
                SyntaxKind::Dot => {
                    let next = self.nth(1);
                    if matches!(next, SyntaxKind::Ident | SyntaxKind::DecimalNumber) || next.is_keyword() {
                        self.start_node_at(cp, SyntaxKind::NavExpr);
                        self.bump(); // .
                        self.bump(); // key
                        self.finish_node();
                    } else {
                        break;
                    }
                }
                // Dynamic navigation: .(expr)
                SyntaxKind::DotParen => {
                    self.start_node_at(cp, SyntaxKind::NavExpr);
                    self.bump(); // .(
                    self.parse_expr();
                    self.expect(SyntaxKind::RParen);
                    self.finish_node();
                }
                // Call: f(a, b)
                SyntaxKind::LParen => {
                    self.start_node_at(cp, SyntaxKind::CallExpr);
                    self.bump(); // (
                    // An extern's parameters may end in a rest parameter, `...name: Type`
                    if self.in_extern {
                        self.parse_comma_list(SyntaxKind::RParen, |p: &mut Self| p.parse_maybe_spread(&mut Self::parse_expr));
                    } else {
                        self.parse_comma_list(SyntaxKind::RParen, Self::parse_expr);
                    }
                    self.expect(SyntaxKind::RParen);
                    self.finish_node();
                }
                _ => break,
            }
        }
    }

    fn parse_primary_expr(&mut self) {
        match self.current() {
            SyntaxKind::KwType => self.parse_type_decl(),
            SyntaxKind::KwExtern => self.parse_extern_decl(),
            SyntaxKind::KwWhen | SyntaxKind::KwUnless => self.parse_conditional(),
            SyntaxKind::KwFor => self.parse_for(),
            SyntaxKind::KwWhile => self.parse_while(),
            SyntaxKind::KwBreak | SyntaxKind::KwContinue => {
                self.bump();
            }
            SyntaxKind::KwReturn => {
                self.start_node(SyntaxKind::ReturnExpr);
                self.bump(); // return
                // Parse optional return value (if next token starts an expression)
                if !self.at_end() && !matches!(self.current(),
                    SyntaxKind::KwEnd | SyntaxKind::KwElse | SyntaxKind::RBrace |
                    SyntaxKind::RBracket | SyntaxKind::RParen | SyntaxKind::Error) {
                    self.parse_expr();
                }
                self.finish_node();
            }
            SyntaxKind::LBracket => self.parse_array(),
            SyntaxKind::LBrace => self.parse_object(),
            SyntaxKind::KwTrue
            | SyntaxKind::KwFalse
            | SyntaxKind::KwNull
            | SyntaxKind::KwNone => {
                self.bump();
            }
            SyntaxKind::Ident => {
                if self.nth(1) == SyntaxKind::TemplateLiteral {
                    // Tagged template: ident`...`
                    self.start_node(SyntaxKind::TemplateExpr);
                    self.bump(); // identifier (tag)
                    self.bump(); // template literal token
                    self.finish_node();
                } else {
                    self.bump();
                }
            }
            SyntaxKind::DecimalNumber
            | SyntaxKind::HexNumber
            | SyntaxKind::BinaryNumber => {
                self.bump();
            }
            SyntaxKind::KwNan | SyntaxKind::KwInf => {
                self.bump();
            }
            SyntaxKind::DoubleString | SyntaxKind::SingleString => {
                self.bump();
            }
            SyntaxKind::TemplateLiteral => {
                self.start_node(SyntaxKind::TemplateExpr);
                self.bump(); // template literal token
                self.finish_node();
            }
            SyntaxKind::LParen => {
                self.start_node(SyntaxKind::GroupExpr);
                self.bump(); // (
                self.parse_expr();
                self.expect(SyntaxKind::RParen);
                self.finish_node();
            }
            _ => {
                // Error recovery: emit an error node for the unexpected token
                let span = self.current_span();
                self.errors.push(ParseError {
                    span,
                    message: format!("unexpected {}", self.found()),
                });
                // Leave a closing bracket to the list it closes, so one missing
                // value doesn't swallow the rest of the file. A loop that can't
                // use it skips it (ensure_progress).
                let closer = matches!(self.current(),
                    SyntaxKind::RParen | SyntaxKind::RBracket | SyntaxKind::RBrace);
                if !self.at_end() && !closer {
                    self.start_node(SyntaxKind::Error);
                    self.bump();
                    self.finish_node();
                }
            }
        }
    }


    // ── Type and extern declarations ───────────────────────────────

    /// A loop over items must consume something on each pass. If an item
    /// consumed nothing, skip the token it stopped at, so the loop can't spin;
    /// report it unless an error was reported there already.
    fn ensure_progress(&mut self, before: usize) {
        if self.pos != before || self.at_end() { return; }
        let span = self.current_span();
        if self.errors.last().map_or(true, |e| e.span.start != span.start) {
            self.errors.push(ParseError { span, message: format!("unexpected {}", self.found()) });
        }
        self.start_node(SyntaxKind::Error);
        self.bump();
        self.finish_node();
    }

    /// The current token as an error message shows it.
    fn found(&self) -> String {
        match self.current_text() {
            "" => "end of input".to_string(),
            text => format!("`{text}`"),
        }
    }

    fn current_text(&self) -> &str {
        let mut pos = self.pos;
        while pos < self.tokens.len() {
            let kind = SyntaxKind::from(self.tokens[pos].kind);
            if !kind.is_trivia() {
                return &self.source[self.tokens[pos].span.clone()];
            }
            pos += 1;
        }
        ""
    }

    fn parse_type_decl(&mut self) {
        self.start_node(SyntaxKind::TypeDecl);
        self.bump(); // type
        self.expect(SyntaxKind::Ident); // Name
        self.expect(SyntaxKind::Eq); // =
        self.parse_type_expr(); // type expression
        self.finish_node();
    }

    fn parse_extern_decl(&mut self) {
        self.start_node(SyntaxKind::ExternDecl);
        self.bump(); // extern
        self.in_extern = true;

        // Optional shortcode: extern "Jp" ...
        if self.current() == SyntaxKind::DoubleString || self.current() == SyntaxKind::SingleString {
            self.bump(); // shortcode string
        }

        // Check for contextual `mut`
        if self.current() == SyntaxKind::Ident && self.current_text() == "mut" {
            self.bump(); // mut (consumed as Ident — it's contextual)
        }

        // Parse extern body: name part first (ident or ident.ident(args))
        // Then `:` or `=` followed by a type, or `->` for return type.
        let cp = self.checkpoint();
        self.parse_pratt_expr(0); // parse name / call expression

        if self.current() == SyntaxKind::Colon || self.current() == SyntaxKind::Eq {
            // Binding: extern name: Type  or  extern name = Type
            self.start_node_at(cp, SyntaxKind::AssignExpr);
            self.bump(); // : or =
            self.parse_type_expr();
            self.finish_node();
        }

        // Check for `-> ReturnType` after the expression (function return type)
        if self.current() == SyntaxKind::Arrow {
            self.bump(); // ->
            self.parse_type_expr();
        }

        self.finish_node();
        self.in_extern = false;
    }

    // ── Type expressions ────────────────────────────────────────────
    // Separate parser for type positions. Produces TypeExpr, TypeArray,
    // TypeObject, TypePair, TypeUnion, TypeIntersection, TypeGroup nodes.

    /// Parse a type expression: handles `|` (union) at lowest precedence.
    fn parse_type_expr(&mut self) {
        self.start_node(SyntaxKind::TypeExpr);
        self.parse_type_union();
        self.finish_node();
    }

    /// Union: T | U | V
    fn parse_type_union(&mut self) {
        let cp = self.checkpoint();
        self.parse_type_intersection();
        if self.current() == SyntaxKind::Pipe {
            self.start_node_at(cp, SyntaxKind::TypeUnion);
            while self.eat(SyntaxKind::Pipe) {
                self.parse_type_intersection();
            }
            self.finish_node();
        }
    }

    /// Intersection: T & U & V
    fn parse_type_intersection(&mut self) {
        let cp = self.checkpoint();
        self.parse_type_atom();
        if self.current() == SyntaxKind::Amp {
            self.start_node_at(cp, SyntaxKind::TypeIntersection);
            while self.eat(SyntaxKind::Amp) {
                self.parse_type_atom();
            }
            self.finish_node();
        }
    }

    /// Type atom: scalar, [T], {k: T}, (T)
    fn parse_type_atom(&mut self) {
        match self.current() {
            SyntaxKind::LBracket => self.parse_type_array(),
            SyntaxKind::LBrace => self.parse_type_object(),
            SyntaxKind::LParen => self.parse_type_group(),
            SyntaxKind::Ident | SyntaxKind::KwNull | SyntaxKind::KwNone
            | SyntaxKind::DoubleString | SyntaxKind::SingleString => {
                self.bump(); // scalar type name, literal string type, or null/none
            }
            _ => {
                let span = self.current_span();
                self.errors.push(ParseError {
                    span,
                    message: format!("expected a type, found {}", self.found()),
                });
            }
        }
    }

    /// Type array: [T]
    fn parse_type_array(&mut self) {
        self.start_node(SyntaxKind::TypeArray);
        self.bump(); // [
        if self.current() != SyntaxKind::RBracket {
            self.parse_type_union();
        }
        self.expect(SyntaxKind::RBracket);
        self.finish_node();
    }

    /// Type object: {key: T, key2: U, *: V}
    fn parse_type_object(&mut self) {
        self.start_node(SyntaxKind::TypeObject);
        self.bump(); // {
        while self.current() != SyntaxKind::RBrace && !self.at_end() {
            let before = self.pos;
            self.parse_type_pair();
            self.eat(SyntaxKind::Comma);
            self.ensure_progress(before);
        }
        self.expect(SyntaxKind::RBrace);
        self.finish_node();
    }

    /// Type pair: [mut] key: T  or  [mut] *: T
    fn parse_type_pair(&mut self) {
        self.start_node(SyntaxKind::TypePair);
        // Optional `mut`
        if self.current() == SyntaxKind::Ident && self.current_text() == "mut"
            && (matches!(self.nth(1), SyntaxKind::Ident | SyntaxKind::Star) || self.nth(1).is_keyword())
        {
            self.bump();
        }
        // Key: identifier, keyword, or *
        if self.current() == SyntaxKind::Star {
            self.bump(); // wildcard
        } else if self.current() == SyntaxKind::Ident || self.current().is_keyword() {
            self.bump(); // field name (keywords like `type`, `end` are valid field names)
        }
        self.expect(SyntaxKind::Colon);
        self.parse_type_union(); // value type
        self.finish_node();
    }

    /// Type group: (T) — parenthesized type
    fn parse_type_group(&mut self) {
        self.start_node(SyntaxKind::TypeGroup);
        self.bump(); // (
        self.parse_type_union();
        self.expect(SyntaxKind::RParen);
        self.finish_node();
    }

    // ── Control flow ────────────────────────────────────────────────

    fn parse_conditional(&mut self) {
        self.start_node(SyntaxKind::ConditionalExpr);
        self.bump(); // when | unless
        self.parse_expr(); // condition
        self.expect(SyntaxKind::KwDo);
        self.parse_block();
        if self.current() == SyntaxKind::KwElse {
            self.parse_else_branch();
        }
        self.expect(SyntaxKind::KwEnd);
        self.finish_node();
    }

    fn parse_else_branch(&mut self) {
        self.start_node(SyntaxKind::ElseBranch);
        self.bump(); // else
        if matches!(self.current(), SyntaxKind::KwWhen | SyntaxKind::KwUnless) {
            // else when ... / else unless ...
            self.bump(); // when | unless
            self.parse_expr(); // condition
            self.expect(SyntaxKind::KwDo);
            self.parse_block();
            if self.current() == SyntaxKind::KwElse {
                self.parse_else_branch();
            }
        } else {
            self.parse_block();
        }
        self.finish_node();
    }

    fn parse_for(&mut self) {
        self.start_node(SyntaxKind::ForExpr);
        self.bump(); // for
        self.parse_iter_binding();
        self.expect(SyntaxKind::KwDo);
        self.parse_block();
        self.expect(SyntaxKind::KwEnd);
        self.finish_node();
    }

    fn parse_while(&mut self) {
        self.start_node(SyntaxKind::WhileExpr);
        self.bump(); // while
        self.parse_expr(); // condition
        self.expect(SyntaxKind::KwDo);
        self.parse_block();
        self.expect(SyntaxKind::KwEnd);
        self.finish_node();
    }

    fn parse_block(&mut self) {
        self.start_node(SyntaxKind::Block);
        self.parse_expr_list(&[SyntaxKind::KwEnd, SyntaxKind::KwElse]);
        self.finish_node();
    }

    // ── Iteration bindings ──────────────────────────────────────────

    /// Optionally consume `: TypeExpr` after an identifier in an iteration binding.
    fn parse_optional_type_annotation(&mut self) {
        if self.current() == SyntaxKind::Colon {
            self.bump(); // :
            self.parse_type_expr();
        }
    }

    fn parse_iter_binding(&mut self) {
        self.parse_iter_binding_inner("iteration binding");
    }

    fn parse_iter_binding_inner(&mut self, context: &str) {
        self.start_node(SyntaxKind::IterBinding);
        match self.current() {
            SyntaxKind::Ident => {
                self.bump(); // first ident
                self.parse_optional_type_annotation();
                match self.current() {
                    SyntaxKind::Comma => {
                        self.bump(); // ,
                        self.expect(SyntaxKind::Ident);
                        self.parse_optional_type_annotation();
                        self.expect(SyntaxKind::KwIn);
                        self.parse_expr();
                    }
                    SyntaxKind::Ident if self.current_text() != "of" => {
                        self.bump(); // second ident (comma-less)
                        self.parse_optional_type_annotation();
                        self.expect(SyntaxKind::KwIn);
                        self.parse_expr();
                    }
                    SyntaxKind::KwIn => {
                        self.bump(); // in
                        self.parse_expr();
                    }
                    SyntaxKind::KwOf => {
                        self.bump(); // of
                        self.parse_expr();
                    }
                    _ => {
                        let span = self.current_span();
                        self.errors.push(ParseError {
                            span,
                            message: format!("expected `in`, `of`, or `,` in {context}"),
                        });
                    }
                }
            }
            _ => {
                let span = self.current_span();
                self.errors.push(ParseError {
                    span,
                    message: "expected iteration binding".into(),
                });
            }
        }
        self.finish_node();
    }

    // ── Collections ─────────────────────────────────────────────────

    fn parse_array(&mut self) {
        self.eat_trivia();
        let cp = self.builder.checkpoint();
        self.bump(); // [
        let indexed = self.eat(SyntaxKind::Hash);
        if self.eat(SyntaxKind::RBracket) {
            let kind = if indexed { SyntaxKind::IndexedArrayExpr } else { SyntaxKind::ArrayExpr };
            self.start_node_at(cp, kind);
            self.finish_node();
            return;
        }
        let kind = if indexed { SyntaxKind::IndexedArrayExpr } else { SyntaxKind::ArrayExpr };
        self.parse_collection_body(
            cp, kind, SyntaxKind::ArrayComprehension,
            SyntaxKind::RBracket, Self::parse_expr,
        );
    }

    fn parse_object(&mut self) {
        let cp = self.checkpoint();
        self.bump(); // {
        let indexed = self.eat(SyntaxKind::Hash);
        if self.eat(SyntaxKind::RBrace) {
            let kind = if indexed { SyntaxKind::IndexedObjectExpr } else { SyntaxKind::ObjectExpr };
            self.start_node_at(cp, kind);
            self.finish_node();
            return;
        }
        let kind = if indexed { SyntaxKind::IndexedObjectExpr } else { SyntaxKind::ObjectExpr };
        self.parse_collection_body(
            cp, kind, SyntaxKind::ObjectComprehension,
            SyntaxKind::RBrace, Self::parse_pair,
        );
    }

    /// Shared logic for arrays and objects: parse comma-separated items,
    /// checking for comprehension keywords after each one. If a keyword
    /// is found, wraps as `comp_kind`; otherwise wraps as `list_kind`.
    fn parse_collection_body(
        &mut self,
        cp: rowan::Checkpoint,
        list_kind: SyntaxKind,
        comp_kind: SyntaxKind,
        closer: SyntaxKind,
        mut parse_item: impl FnMut(&mut Self),
    ) {
        self.parse_maybe_spread(&mut parse_item);
        loop {
            if self.try_comprehension_tail(cp, comp_kind, closer) { return; }
            if self.current() == closer || self.at_end() { break; }
            self.eat(SyntaxKind::Comma);
            if self.current() == closer { break; }
            let before = self.pos;
            self.parse_maybe_spread(&mut parse_item);
            self.ensure_progress(before);
        }
        self.start_node_at(cp, list_kind);
        self.expect(closer);
        self.finish_node();
    }

    /// If `...` is next, wrap the following item in a SpreadExpr node.
    fn parse_maybe_spread(&mut self, parse_item: &mut impl FnMut(&mut Self)) {
        if self.current() == SyntaxKind::DotDotDot {
            self.start_node(SyntaxKind::SpreadExpr);
            self.bump(); // ...
            self.parse_expr();
            self.finish_node();
        } else {
            parse_item(self);
        }
    }

    /// Parse a single object pair: `key: value`, wrapped in a Pair node.
    fn parse_pair(&mut self) {
        self.start_node(SyntaxKind::Pair);
        self.parse_obj_key();
        self.expect(SyntaxKind::Colon);
        self.parse_expr();
        self.finish_node();
    }

    fn parse_obj_key(&mut self) {
        match self.current() {
            kind if kind == SyntaxKind::Ident || kind.is_keyword() => {
                // Check for `mut` modifier: `mut fieldname: Type` or `mut *: Type`
                if self.current_text() == "mut"
                    && (matches!(self.nth(1), SyntaxKind::Ident | SyntaxKind::Star) || self.nth(1).is_keyword()) {
                    self.bump(); // mut (contextual modifier)
                    self.bump(); // field name or *
                } else {
                    self.bump(); // plain field name (keywords like `type` are valid keys)
                }
            }
            SyntaxKind::Star => {
                // Also handle `mut *:` — mut before wildcard
                self.bump()
            }
            SyntaxKind::DecimalNumber | SyntaxKind::HexNumber | SyntaxKind::BinaryNumber => {
                self.bump()
            }
            SyntaxKind::DoubleString | SyntaxKind::SingleString => self.bump(),
            SyntaxKind::TemplateLiteral => {
                self.start_node(SyntaxKind::TemplateExpr);
                self.bump();
                self.finish_node();
            }
            SyntaxKind::LParen => {
                self.start_node(SyntaxKind::GroupExpr);
                self.bump(); // (
                self.parse_expr();
                self.expect(SyntaxKind::RParen);
                self.finish_node();
            }
            _ => {
                let span = self.current_span();
                self.errors.push(ParseError {
                    span,
                    message: "expected object key".into(),
                });
            }
        }
    }

    fn parse_iter_binding_comprehension(&mut self) {
        self.parse_iter_binding_inner("comprehension binding");
    }

    // ── Comprehension tail ───────────────────────────────────────

    /// If the current token is a comprehension keyword (`for`/`while`/`in`/`of`),
    /// wrap everything from `cp` onward as a comprehension node and return true.
    fn try_comprehension_tail(
        &mut self,
        cp: rowan::Checkpoint,
        kind: SyntaxKind,
        closer: SyntaxKind,
    ) -> bool {
        match self.current() {
            SyntaxKind::KwFor => {
                self.start_node_at(cp, kind);
                self.bump();
                self.parse_iter_binding_comprehension();
                self.expect(closer);
                self.finish_node();
                true
            }
            SyntaxKind::KwWhile | SyntaxKind::KwIn | SyntaxKind::KwOf => {
                self.start_node_at(cp, kind);
                self.bump();
                self.parse_expr();
                self.expect(closer);
                self.finish_node();
                true
            }
            _ => false,
        }
    }

    // ── Utilities ───────────────────────────────────────────────────

    /// Parse a comma-separated list of items until `closer`.
    /// Handles empty lists, trailing commas, and optional commas.
    fn parse_comma_list(&mut self, closer: SyntaxKind, mut parse_item: impl FnMut(&mut Self)) {
        if self.current() == closer { return; }
        parse_item(self);
        while !self.at_end() && self.current() != closer {
            self.eat(SyntaxKind::Comma);
            if self.current() == closer { break; }
            let before = self.pos;
            parse_item(self);
            self.ensure_progress(before);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lexer;
    use crate::syntax::SyntaxNode;

    fn parse_str(source: &str) -> (SyntaxNode, Vec<ParseError>) {
        let tokens = lexer::lex(source);
        let (green, errors) = parse(source, &tokens);
        (SyntaxNode::new_root(green), errors)
    }

    #[test]
    fn unreadable_character_is_an_error_not_the_end() {
        let (tree, errors) = parse_str("a = 1\n\\\nb = 2");
        assert_eq!(errors.len(), 1, "{errors:?}");
        assert!(errors[0].message.contains("unexpected `\\`"), "{errors:?}");
        assert!(tree.text().to_string().contains("b = 2"));
        let assigns = tree.descendants().filter(|n| n.kind() == SyntaxKind::AssignExpr).count();
        assert_eq!(assigns, 2, "the statement after the bad character is still parsed");
    }

    #[test]
    fn missing_colon_does_not_swallow_the_rest() {
        let (_, errors) = parse_str("x = {ok: false, error}\ny = 1\nz = [1, 2]");
        assert_eq!(errors.len(), 1, "{errors:?}");
        assert_eq!(errors[0].message, "expected `:`, found `}`");
    }

    #[test]
    fn malformed_type_object_does_not_hang() {
        let (_, errors) = parse_str("type T = {a: 1}");
        assert_eq!(errors.len(), 1, "{errors:?}");
        assert_eq!(errors[0].message, "expected a type, found `1`");
    }

    #[test]
    fn extern_rest_parameter() {
        assert_no_errors("extern html(parts: [str], ...values: some) -> str");
        let (_, errors) = parse_str("f(...xs)");
        assert_eq!(errors.len(), 1, "spread isn't an argument outside extern: {errors:?}");
    }

    #[test]
    fn assignment_targets() {
        for ok in ["x = 1", "a.b = 1", "a.(k) = 1", "a.b.c += 1", "x: int = 1", "old = x := 2",
                   "res.headers.content-type = \"x\"", "extern db.get(key: str) -> str | none", "extern mut status: int"] {
            assert_no_errors(ok);
        }
        let (_, errors) = parse_str("snippet-1 = 5");
        assert_eq!(errors.len(), 1);
        assert!(errors[0].message.contains("a hyphen must be followed by a letter"), "{errors:?}");
        assert_eq!(errors[0].span, 0..9);
        for bad in ["1 = 2", "f(x) = 1", "a + b = 1", "\"s\" = 1"] {
            let (_, errors) = parse_str(bad);
            assert_eq!(errors.len(), 1, "{bad}: {errors:?}");
            assert!(errors[0].message.starts_with("cannot assign to"), "{bad}: {errors:?}");
        }
    }

    fn assert_no_errors(source: &str) -> SyntaxNode {
        let (tree, errors) = parse_str(source);
        assert!(errors.is_empty(), "unexpected errors: {errors:?}");
        tree
    }

    #[test]
    fn parse_simple_literal() {
        let tree = assert_no_errors("42");
        assert_eq!(tree.kind(), SyntaxKind::Root);
        // Should contain a single DecimalNumber leaf
        let children: Vec<_> = tree
            .children_with_tokens()
            .filter_map(|c| c.into_token())
            .filter(|t| t.kind() != SyntaxKind::Whitespace)
            .collect();
        assert_eq!(children.len(), 1);
        assert_eq!(children[0].kind(), SyntaxKind::DecimalNumber);
        assert_eq!(children[0].text(), "42");
    }

    #[test]
    fn parse_binary_expr() {
        let tree = assert_no_errors("1 + 2");
        // Root → BinaryExpr(1, +, 2)
        let bin = tree
            .children()
            .find(|n| n.kind() == SyntaxKind::BinaryExpr)
            .expect("expected BinaryExpr node");
        let tokens: Vec<_> = bin
            .children_with_tokens()
            .filter_map(|c| c.into_token())
            .filter(|t| !t.kind().is_trivia())
            .collect();
        assert_eq!(tokens.len(), 3);
        assert_eq!(tokens[0].text(), "1");
        assert_eq!(tokens[1].text(), "+");
        assert_eq!(tokens[2].text(), "2");
    }

    #[test]
    fn parse_precedence() {
        // 1 + 2 * 3 should parse as 1 + (2 * 3)
        let tree = assert_no_errors("1 + 2 * 3");
        let add = tree
            .children()
            .find(|n| n.kind() == SyntaxKind::BinaryExpr)
            .expect("expected outer BinaryExpr");
        // The RHS of the add should be another BinaryExpr (mul)
        let mul = add
            .children()
            .find(|n| n.kind() == SyntaxKind::BinaryExpr)
            .expect("expected nested BinaryExpr for multiplication");
        let tokens: Vec<_> = mul
            .children_with_tokens()
            .filter_map(|c| c.into_token())
            .filter(|t| !t.kind().is_trivia())
            .collect();
        assert_eq!(tokens[1].text(), "*");
    }

    #[test]
    fn parse_conditional() {
        let tree = assert_no_errors("when x do y end");
        let cond = tree
            .children()
            .find(|n| n.kind() == SyntaxKind::ConditionalExpr)
            .expect("expected ConditionalExpr");
        // Should contain KwWhen, Ident(x), KwDo, Block, KwEnd
        let kinds: Vec<_> = cond
            .children_with_tokens()
            .filter(|c| {
                c.as_token()
                    .map_or(true, |t| !t.kind().is_trivia())
            })
            .map(|c| match c {
                rowan::NodeOrToken::Node(n) => n.kind(),
                rowan::NodeOrToken::Token(t) => t.kind(),
            })
            .collect();
        assert!(kinds.contains(&SyntaxKind::KwWhen));
        assert!(kinds.contains(&SyntaxKind::KwDo));
        assert!(kinds.contains(&SyntaxKind::Block));
        assert!(kinds.contains(&SyntaxKind::KwEnd));
    }

    #[test]
    fn parse_for_loop() {
        let tree = assert_no_errors("for x in items do x end");
        let for_node = tree
            .children()
            .find(|n| n.kind() == SyntaxKind::ForExpr)
            .expect("expected ForExpr");
        assert!(for_node.children().any(|n| n.kind() == SyntaxKind::IterBinding));
        assert!(for_node.children().any(|n| n.kind() == SyntaxKind::Block));
    }

    #[test]
    fn parse_array_literal() {
        let tree = assert_no_errors("[1, 2, 3]");
        let arr = tree
            .children()
            .find(|n| n.kind() == SyntaxKind::ArrayExpr)
            .expect("expected ArrayExpr");
        // Should have brackets + 3 numbers + commas
        let nums: Vec<_> = arr
            .children_with_tokens()
            .filter_map(|c| c.into_token())
            .filter(|t| t.kind() == SyntaxKind::DecimalNumber)
            .collect();
        assert_eq!(nums.len(), 3);
    }

    #[test]
    fn parse_object_literal() {
        let tree = assert_no_errors("{a: 1, b: 2}");
        let obj = tree
            .children()
            .find(|n| n.kind() == SyntaxKind::ObjectExpr)
            .expect("expected ObjectExpr");
        let pairs: Vec<_> = obj
            .children()
            .filter(|n| n.kind() == SyntaxKind::Pair)
            .collect();
        assert_eq!(pairs.len(), 2);
    }

    #[test]
    fn parse_navigation() {
        let tree = assert_no_errors("foo.bar.baz");
        // Should be NavExpr(NavExpr(foo, bar), baz)
        let nav = tree
            .children()
            .find(|n| n.kind() == SyntaxKind::NavExpr)
            .expect("expected NavExpr");
        // The outer nav should contain a nested nav
        assert!(nav.children().any(|n| n.kind() == SyntaxKind::NavExpr));
    }

    #[test]
    fn parse_call() {
        let tree = assert_no_errors("foo(1, 2)");
        let call = tree
            .children()
            .find(|n| n.kind() == SyntaxKind::CallExpr)
            .expect("expected CallExpr");
        let nums: Vec<_> = call
            .descendants_with_tokens()
            .filter_map(|c| c.into_token())
            .filter(|t| t.kind() == SyntaxKind::DecimalNumber)
            .collect();
        assert_eq!(nums.len(), 2);
    }

    #[test]
    fn parse_error_recovery() {
        // Invalid token in expression position — should produce an error
        // but still return a tree
        let (tree, errors) = parse_str(")");
        assert!(!errors.is_empty());
        assert_eq!(tree.kind(), SyntaxKind::Root);
    }

    #[test]
    fn parse_unary() {
        let tree = assert_no_errors("-x");
        let unary = tree
            .children()
            .find(|n| n.kind() == SyntaxKind::UnaryExpr)
            .expect("expected UnaryExpr");
        let tokens: Vec<_> = unary
            .children_with_tokens()
            .filter_map(|c| c.into_token())
            .filter(|t| !t.kind().is_trivia())
            .collect();
        assert_eq!(tokens[0].text(), "-");
        assert_eq!(tokens[1].text(), "x");
    }

    #[test]
    fn parse_assignment() {
        let tree = assert_no_errors("x = 1");
        let assign = tree
            .children()
            .find(|n| n.kind() == SyntaxKind::AssignExpr)
            .expect("expected AssignExpr");
        let tokens: Vec<_> = assign
            .children_with_tokens()
            .filter_map(|c| c.into_token())
            .filter(|t| !t.kind().is_trivia())
            .collect();
        assert_eq!(tokens[0].text(), "x");
        assert_eq!(tokens[1].text(), "=");
        assert_eq!(tokens[2].text(), "1");
    }

    #[test]
    fn parse_else_chain() {
        let tree = assert_no_errors("when x do 1 else when y do 2 else 3 end");
        let cond = tree
            .children()
            .find(|n| n.kind() == SyntaxKind::ConditionalExpr)
            .expect("expected ConditionalExpr");
        let else_branch = cond
            .children()
            .find(|n| n.kind() == SyntaxKind::ElseBranch)
            .expect("expected ElseBranch");
        // Should contain a nested else branch
        assert!(else_branch
            .children()
            .any(|n| n.kind() == SyntaxKind::ElseBranch));
    }

    #[test]
    fn parse_string() {
        assert_no_errors(r#""hello world""#);
        assert_no_errors("'single quoted'");
    }

    #[test]
    fn parse_range() {
        let tree = assert_no_errors("1..10");
        assert!(tree
            .children()
            .any(|n| n.kind() == SyntaxKind::RangeExpr));
    }

    #[test]
    fn parse_while_loop() {
        assert_no_errors("while x do y end");
    }

    #[test]
    fn parse_empty_collections() {
        assert_no_errors("[]");
        assert_no_errors("{}");
    }

    #[test]
    fn parse_array_comprehension() {
        assert_no_errors("[x for v in items]");
    }

    #[test]
    fn parse_group() {
        let tree = assert_no_errors("(1 + 2)");
        assert!(tree
            .children()
            .any(|n| n.kind() == SyntaxKind::GroupExpr));
    }

    #[test]
    fn lossless_roundtrip() {
        // The CST must preserve all source text including trivia
        let source = "when x  do\n  y + 1\nend";
        let tree = assert_no_errors(source);
        assert_eq!(tree.text().to_string(), source);
    }

    #[test]
    fn parse_template_literal() {
        let tree = assert_no_errors("`hello`");
        assert!(tree
            .children()
            .any(|n| n.kind() == SyntaxKind::TemplateExpr));
    }

    #[test]
    fn parse_template_with_interpolation() {
        let tree = assert_no_errors(r"`hello ${name}`");
        let tmpl = tree
            .children()
            .find(|n| n.kind() == SyntaxKind::TemplateExpr)
            .expect("expected TemplateExpr");
        // Should contain a TemplateLiteral token
        let tokens: Vec<_> = tmpl
            .children_with_tokens()
            .filter_map(|c| c.into_token())
            .filter(|t| t.kind() == SyntaxKind::TemplateLiteral)
            .collect();
        assert_eq!(tokens.len(), 1);
    }

    #[test]
    fn parse_tagged_template() {
        let tree = assert_no_errors(r"html`<p>${text}</p>`");
        let tmpl = tree
            .children()
            .find(|n| n.kind() == SyntaxKind::TemplateExpr)
            .expect("expected TemplateExpr");
        // Should contain an Ident token (tag) and a TemplateLiteral token
        let tokens: Vec<_> = tmpl
            .children_with_tokens()
            .filter_map(|c| c.into_token())
            .filter(|t| !t.kind().is_trivia())
            .collect();
        assert!(tokens.iter().any(|t| t.kind() == SyntaxKind::Ident));
        assert!(tokens.iter().any(|t| t.kind() == SyntaxKind::TemplateLiteral));
    }

    #[test]
    fn parse_type_decl() {
        let tree = assert_no_errors("type Headers = {*: string}");
        let decl = tree
            .children()
            .find(|n| n.kind() == SyntaxKind::TypeDecl)
            .expect("expected TypeDecl node");
        assert!(decl.children_with_tokens().any(|c| c
            .as_token()
            .map_or(false, |t| t.kind() == SyntaxKind::KwType)));
    }

    #[test]
    fn parse_type_union() {
        assert_no_errors(r#"type HttpMethod = "GET" | "POST" | "PUT""#);
    }

    #[test]
    fn parse_type_array() {
        assert_no_errors("type Names = [string]");
    }

    #[test]
    fn parse_extern_simple() {
        assert_no_errors("extern config = unknown");
    }

    #[test]
    fn parse_extern_object() {
        assert_no_errors("extern req = {\n  method: string\n  path: string\n}");
    }

    #[test]
    fn parse_extern_mut() {
        let tree = assert_no_errors("extern mut res = {status: integer}");
        let decl = tree
            .children()
            .find(|n| n.kind() == SyntaxKind::ExternDecl)
            .expect("expected ExternDecl node");
        let has_mut = decl.children_with_tokens().any(|c| {
            c.as_token().map_or(false, |t| t.text() == "mut")
        });
        assert!(has_mut);
    }

    #[test]
    fn parse_extern_function() {
        // Function signatures may have parse errors on `:` inside args — that's OK
        let (tree, _errors) = parse_str("extern json.parse(text: string) -> some");
        let decl = tree
            .children()
            .find(|n| n.kind() == SyntaxKind::ExternDecl)
            .expect("expected ExternDecl node");
        assert!(decl.text().to_string().contains("json"));
    }

    #[test]
    fn parse_extern_function_no_return() {
        let (_tree, _errors) = parse_str("extern log.info(message: some)");
        // Should parse without panic — errors on `:` are acceptable
    }

    #[test]
    fn parse_wildcard_object_key() {
        assert_no_errors("{*: string}");
    }

    #[test]
    fn mut_is_not_a_keyword() {
        assert_no_errors("mut = 42");
        let tokens = crate::lexer::lex("mut");
        let non_trivia: Vec<_> = tokens
            .iter()
            .filter(|t| {
                !matches!(
                    t.kind,
                    crate::lexer::TokenKind::Whitespace
                        | crate::lexer::TokenKind::LineComment
                        | crate::lexer::TokenKind::BlockComment
                )
            })
            .collect();
        assert_eq!(non_trivia[0].kind, crate::lexer::TokenKind::Ident);
    }

    #[test]
    fn parse_rexd_file_inline() {
        let source = r#"
            type Headers = {*: string | [string]}
            type HttpMethod = "GET" | "POST" | "PUT" | "DELETE"

            extern req = {
              method: HttpMethod
              path: string
              headers: Headers
            }

            extern mut res = {status: integer, headers: Headers}
            extern config = unknown

            extern json.parse(text: string) = some
            extern log.info(message: some)
        "#;
        let (_tree, errors) = parse_str(source);
        // Some errors on `:` in function args are expected, but no panics
        let _ = errors;
    }

    #[test]
    fn parse_real_rexd_file() {
        let manifest_dir = env!("CARGO_MANIFEST_DIR");
        let path = std::path::Path::new(manifest_dir)
            .join("../../examples/knowledge-base/rex-serve.rexd");
        let source = std::fs::read_to_string(path).unwrap();
        let tokens = crate::lexer::lex(&source);
        let (_tree, _errors) = parse(&source, &tokens);
        // Errors on `:` and `...` in function args are expected
        // The important thing is: no panic, and TypeDecl/ExternDecl nodes exist
    }

    #[test]
    fn parse_return() {
        assert_no_errors("return 42");
        assert_no_errors("return");
        assert_no_errors("when x do return y end");
    }
}
