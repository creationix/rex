use std::collections::HashMap;
use std::path::{Path, PathBuf};
use rex_core::typecheck::DomainSchema;

/// A compiled route entry.
#[derive(Debug, Clone)]
pub struct CompiledRoute {
    /// The URL pattern segments, e.g. ["api", "users", ":id"]
    pub segments: Vec<Segment>,
    /// Pre-compiled REXC bytecode for the handler
    pub bytecode: String,
    /// Source file path (for error messages and reload)
    pub source_path: PathBuf,
    /// Specificity score (higher = more specific)
    pub specificity: u32,
}

/// A compiled middleware entry.
#[derive(Debug, Clone)]
pub struct CompiledMiddleware {
    /// The path prefix this middleware applies to (e.g. "/" or "/api/" or "/[owner]/"), for logs
    pub prefix: String,
    /// The prefix as segments: a folder named `[owner]` matches any one segment
    pub segments: Vec<Segment>,
    /// Depth in the directory tree (0 = root)
    pub depth: usize,
    /// Pre-compiled REXC bytecode
    pub bytecode: String,
    /// Source file path
    pub source_path: PathBuf,
}

/// A static file entry.
#[derive(Debug, Clone)]
pub struct StaticFile {
    /// URL path this file is served at
    pub url_path: String,
    /// Absolute filesystem path
    pub fs_path: PathBuf,
    /// MIME type
    pub content_type: String,
}

/// A single path segment in a route pattern.
#[derive(Debug, Clone)]
pub enum Segment {
    /// Exact literal match
    Static(String),
    /// Dynamic parameter `[name]`
    Param(String),
    /// Catch-all `[...name]`
    CatchAll(String),
}

/// The complete route table, built from the filesystem.
#[derive(Debug, Clone)]
pub struct RouteTable {
    pub routes: Vec<CompiledRoute>,
    pub middlewares: Vec<CompiledMiddleware>,
    pub static_files: Vec<StaticFile>,
    /// WebSocket transform scripts: channel name → compiled bytecode.
    /// Loaded from `_ws/{channel}.rex` files.
    pub ws_transforms: std::collections::HashMap<String, String>,
    /// Each file's last version without errors, which a later build keeps
    /// while the file has errors.
    pub last_good: HashMap<PathBuf, String>,
}

/// Result of matching a request path against the route table.
pub struct RouteMatch<'a> {
    pub route: &'a CompiledRoute,
    pub params: Vec<(String, String)>,
}

impl RouteTable {
    /// Scan a directory tree, check and compile every route, middleware and transform.
    /// A file with errors never runs: it keeps its last good version from `previous`,
    /// or, with none, a route answers 500 and a transform drops its messages.
    /// Returns the table and how many files have errors.
    pub fn build_with_domain(
        routes_dir: &Path,
        domain: Option<&str>,
        schema: Option<&DomainSchema>,
        previous: Option<&RouteTable>,
    ) -> (Self, u32) {
        let mut routes = Vec::new();
        let mut middlewares = Vec::new();
        let mut static_files = Vec::new();
        let mut ws_transforms = std::collections::HashMap::new();
        let mut builder = Builder {
            domain,
            schema,
            previous: previous.map(|t| &t.last_good),
            last_good: HashMap::new(),
            broken: 0,
        };

        // Scan _ws/ directory for WebSocket transform scripts
        let ws_dir = routes_dir.join("_ws");
        if ws_dir.is_dir() {
            if let Ok(entries) = std::fs::read_dir(&ws_dir) {
                for entry in entries.filter_map(|e| e.ok()) {
                    let path = entry.path();
                    let name = entry.file_name().to_string_lossy().to_string();
                    if name.ends_with(".rex") && path.is_file() {
                        let channel = name.trim_end_matches(".rex").to_string();
                        let source = std::fs::read_to_string(&path).unwrap_or_default();
                        let bytecode = builder.compile_file(&path, &source, Broken::DropMessages);
                        tracing::info!("  ws transform: {channel} ← {}", path.display());
                        ws_transforms.insert(channel, bytecode);
                    }
                }
            }
        }

        scan_directory(routes_dir, routes_dir, &mut routes, &mut middlewares, &mut static_files, &mut builder);

        // Sort routes by specificity (most specific first)
        routes.sort_by(|a, b| b.specificity.cmp(&a.specificity));

        // Sort middlewares by depth (root first)
        middlewares.sort_by_key(|m| m.depth);

        let broken = builder.broken;
        (RouteTable { routes, middlewares, static_files, ws_transforms, last_good: builder.last_good }, broken)
    }

    /// Match a request path against the route table.
    pub fn match_route(&self, path: &str) -> Option<RouteMatch<'_>> {
        let path = path.trim_end_matches('/');
        let path = if path.is_empty() { "/" } else { path };
        let request_segments: Vec<&str> = if path == "/" {
            vec![]
        } else {
            path.split('/').skip(1).collect()
        };

        for route in &self.routes {
            if let Some(params) = match_segments(&route.segments, &request_segments) {
                return Some(RouteMatch { route, params });
            }
        }
        None
    }

    /// Find the static file matching a URL path.
    pub fn match_static(&self, path: &str) -> Option<&StaticFile> {
        let path = path.trim_end_matches('/');
        let path = if path.is_empty() { "/" } else { path };

        // Exact match
        if let Some(f) = self.static_files.iter().find(|f| f.url_path == path) {
            return Some(f);
        }

        // Directory index (index.html)
        let index_path = if path == "/" {
            "/index.html".to_string()
        } else {
            format!("{path}/index.html")
        };
        self.static_files.iter().find(|f| f.url_path == index_path)
    }

    /// Collect middlewares applicable to a given path, in order (root first).
    /// The middlewares whose folder holds `file`, root first.
    pub fn middlewares_for_file(&self, file: &Path) -> Vec<&CompiledMiddleware> {
        self.middlewares.iter()
            .filter(|m| m.source_path.parent().is_some_and(|folder| file.starts_with(folder)))
            .collect()
    }

    /// For a path no file matched: the middlewares whose folder the path would be in, root first. A folder named
    /// `[param]` matches any one segment, and `[...rest]` all that remain.
    pub fn middlewares_for(&self, path: &str) -> Vec<&CompiledMiddleware> {
        let request: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
        self.middlewares.iter()
            .filter(|m| {
                for (i, segment) in m.segments.iter().enumerate() {
                    match segment {
                        Segment::CatchAll(_) => return i < request.len(),
                        Segment::Param(_) if i < request.len() => {}
                        Segment::Static(s) if request.get(i) == Some(&s.as_str()) => {}
                        _ => return false,
                    }
                }
                true
            })
            .collect()
    }
}

fn scan_directory(
    base: &Path,
    dir: &Path,
    routes: &mut Vec<CompiledRoute>,
    middlewares: &mut Vec<CompiledMiddleware>,
    static_files: &mut Vec<StaticFile>,
    builder: &mut Builder,
) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };

    let mut entries: Vec<_> = entries.filter_map(|e| e.ok()).collect();
    entries.sort_by_key(|e| e.file_name());

    for entry in entries {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();

        if path.is_dir() {
            if name.starts_with('_') {
                // Private directory — skip routing but don't scan
                continue;
            }
            scan_directory(base, &path, routes, middlewares, static_files, builder);
            continue;
        }

        // Skip non-files
        if !path.is_file() { continue; }

        if name == "_middleware.rex" {
            // Middleware
            let source = std::fs::read_to_string(&path).unwrap_or_default();
            let bytecode = builder.compile_file(&path, &source, Broken::Answer500);
            let rel = dir.strip_prefix(base).unwrap_or(Path::new(""));
            let prefix = if rel.as_os_str().is_empty() {
                "/".to_string()
            } else {
                format!("/{}/", rel.to_string_lossy())
            };
            let depth = rel.components().count();
            let segments = rel.components()
                .map(|c| parse_segment(&c.as_os_str().to_string_lossy()))
                .collect();
            middlewares.push(CompiledMiddleware {
                prefix,
                segments,
                depth,
                bytecode,
                source_path: path,
            });
            continue;
        }

        if name.starts_with('_') {
            // Private file — skip
            continue;
        }

        if name.ends_with(".rex") {
            // Route handler
            let source = std::fs::read_to_string(&path).unwrap_or_default();
            let bytecode = builder.compile_file(&path, &source, Broken::Answer500);
            let segments = path_to_segments(base, &path);
            let specificity = compute_specificity(&segments);
            routes.push(CompiledRoute {
                segments,
                bytecode,
                source_path: path,
                specificity,
            });
        } else {
            // Static file
            let rel = path.strip_prefix(base).unwrap_or(&path);
            let url_path = format!("/{}", rel.to_string_lossy().replace('\\', "/"));
            let content_type = mime_guess::from_path(&path)
                .first_or_octet_stream()
                .to_string();
            static_files.push(StaticFile {
                url_path,
                fs_path: path,
                content_type,
            });
        }
    }
}

/// What a file with errors and no good version does instead.
enum Broken {
    /// A handler or middleware answers 500, naming the first error.
    Answer500,
    /// A WebSocket transform drops every message.
    DropMessages,
}

/// Checks and compiles each file of one build of the route table.
struct Builder<'a> {
    domain: Option<&'a str>,
    schema: Option<&'a DomainSchema>,
    /// The last good version of each file, from the build before this one.
    previous: Option<&'a HashMap<PathBuf, String>>,
    last_good: HashMap<PathBuf, String>,
    /// Files with errors.
    broken: u32,
}

impl Builder<'_> {
    /// Check a route, middleware or transform, then compile it. A file with errors
    /// never runs what it says: its last good version runs instead, or, with none,
    /// a program that fails visibly. Every diagnostic is logged.
    fn compile_file(&mut self, path: &Path, source: &str, broken: Broken) -> String {
        use rex_core::typecheck::{Diagnostic, DiagnosticKind};
        // With a domain, the checker reports parse errors first, then type errors.
        // Without one, every request variable would be undefined: only parsing is checked.
        let diagnostics: Vec<Diagnostic> = match self.schema {
            Some(schema) => rex_core::typecheck::check_source(source, schema),
            None => rex_core::parser::parse(source, &rex_core::lexer::lex(source)).1
                .into_iter()
                .map(|e| Diagnostic { kind: DiagnosticKind::Error, span: e.span, message: e.message })
                .collect(),
        };
        let mut first_error = None;
        for d in &diagnostics {
            let (line, col) = line_col(source, d.span.start);
            match d.kind {
                DiagnosticKind::Error => {
                    tracing::error!("{}:{}:{}: {}", path.display(), line, col, d.message);
                    first_error.get_or_insert((line, &d.message));
                }
                DiagnosticKind::Warning => tracing::warn!("{}:{}:{}: {}", path.display(), line, col, d.message),
            }
        }

        if first_error.is_none() {
            let compiled = match self.domain {
                Some(d) => rex_core::try_compile_with_domain(source, d),
                None => rex_core::try_compile(source),
            };
            if let Ok(bytecode) = compiled {
                self.last_good.insert(path.to_path_buf(), bytecode.clone());
                return bytecode;
            }
        }

        self.broken += 1;
        if let Some(bytecode) = self.previous.and_then(|p| p.get(path)) {
            tracing::error!("{}: has errors, so its last good version runs until they're fixed", path.display());
            self.last_good.insert(path.to_path_buf(), bytecode.clone());
            return bytecode.clone();
        }
        let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let detail = match first_error {
            Some((line, message)) => format!("{name}:{line}: {message}"),
            None => format!("{name}: doesn't compile"),
        };
        match broken {
            Broken::Answer500 => {
                tracing::error!("{}: has errors, so it answers 500 until they're fixed", path.display());
                let detail = serde_json::to_string(&detail).unwrap_or_default();
                rex_core::compile(&format!("res.status = 500\nreturn {{ok: false, error: \"route_has_errors\", detail: {detail}}}"))
            }
            Broken::DropMessages => {
                tracing::error!("{}: has errors, so its channel drops every message until they're fixed", path.display());
                rex_core::compile("none")
            }
        }
    }
}

fn line_col(source: &str, offset: usize) -> (usize, usize) {
    let mut line = 1;
    let mut col = 1;
    for (i, c) in source.char_indices() {
        if i >= offset { break; }
        if c == '\n' { line += 1; col = 1; } else { col += 1; }
    }
    (line, col)
}

fn path_to_segments(base: &Path, file: &Path) -> Vec<Segment> {
    let rel = file.strip_prefix(base).unwrap_or(file);
    let stem = rel.with_extension(""); // strip .rex
    let path_str = stem.to_string_lossy().replace('\\', "/");

    if path_str == "index" {
        return vec![];
    }

    let mut segments = Vec::new();
    for part in path_str.split('/') {
        if part == "index" {
            // index.rex in a subdirectory maps to the directory itself
            continue;
        }
        segments.push(parse_segment(part));
    }
    segments
}

fn parse_segment(s: &str) -> Segment {
    if s.starts_with("[...") && s.ends_with(']') {
        let name = s[4..s.len()-1].to_string();
        Segment::CatchAll(name)
    } else if s.starts_with('[') && s.ends_with(']') {
        let name = s[1..s.len()-1].to_string();
        Segment::Param(name)
    } else {
        Segment::Static(s.to_string())
    }
}

fn compute_specificity(segments: &[Segment]) -> u32 {
    let mut score = 0u32;
    for (i, seg) in segments.iter().enumerate() {
        let position_weight = (segments.len() - i) as u32;
        match seg {
            Segment::Static(_) => score += 100 * position_weight,
            Segment::Param(_) => score += 10 * position_weight,
            Segment::CatchAll(_) => score += 1,
        }
    }
    // Longer paths are more specific
    score += segments.len() as u32 * 1000;
    score
}

fn match_segments(pattern: &[Segment], request: &[&str]) -> Option<Vec<(String, String)>> {
    let mut params = Vec::new();
    let mut ri = 0;

    for seg in pattern.iter() {
        match seg {
            Segment::Static(expected) => {
                if ri >= request.len() || request[ri] != expected.as_str() {
                    return None;
                }
                ri += 1;
            }
            Segment::Param(name) => {
                if ri >= request.len() {
                    return None;
                }
                params.push((name.clone(), request[ri].to_string()));
                ri += 1;
            }
            Segment::CatchAll(name) => {
                // Consume all remaining segments
                let rest: Vec<&str> = request[ri..].to_vec();
                params.push((name.clone(), rest.join("/")));
                return Some(params);
            }
        }
    }

    // All pattern segments matched — request must also be fully consumed
    if ri == request.len() {
        Some(params)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn middleware(folder: &str) -> CompiledMiddleware {
        let segments: Vec<Segment> = folder.split('/').filter(|s| !s.is_empty()).map(parse_segment).collect();
        CompiledMiddleware {
            prefix: format!("/{folder}"),
            depth: segments.len(),
            segments,
            bytecode: String::new(),
            source_path: Path::new(folder).join("_middleware.rex"),
        }
    }

    #[test]
    fn middleware_folders_match_by_segment() {
        let table = RouteTable {
            routes: vec![],
            middlewares: ["", "api", "[owner]/[repo]", "docs/[...rest]"].map(middleware).to_vec(),
            static_files: vec![],
            ws_transforms: HashMap::new(),
            last_good: HashMap::new(),
        };
        let matched = |path: &str| table.middlewares_for(path).iter().map(|m| m.prefix.clone()).collect::<Vec<_>>();
        assert_eq!(matched("/"), ["/"]);
        assert_eq!(matched("/api/account"), ["/", "/api", "/[owner]/[repo]"]);
        assert_eq!(matched("/ada/notes/settings"), ["/", "/[owner]/[repo]"]);
        assert_eq!(matched("/ada/notes"), ["/", "/[owner]/[repo]"]);
        assert_eq!(matched("/ada"), ["/"]);
        assert_eq!(matched("/apis"), ["/"]);
        assert_eq!(matched("/docs/a/b"), ["/", "/[owner]/[repo]", "/docs/[...rest]"]);
        assert_eq!(matched("/docs"), ["/"]);

        // With a file, only the folders holding it: api/account.rex isn't in [owner]/[repo]
        let for_file = |file: &str| table.middlewares_for_file(Path::new(file)).iter().map(|m| m.prefix.clone()).collect::<Vec<_>>();
        assert_eq!(for_file("api/account.rex"), ["/", "/api"]);
        assert_eq!(for_file("[owner]/[repo]/settings.rex"), ["/", "/[owner]/[repo]"]);
        assert_eq!(for_file("[owner]/index.rex"), ["/"]);
    }
}
