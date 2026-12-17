use incode_core::{IncodeError, Result};
use serde::{Deserialize, Serialize};
use tree_sitter::{Node, Parser};

/// Supported AST-parsed source languages.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LanguageKind {
    Rust,
    TypeScript,
    Tsx,
    JavaScript,
    Python,
    C,
    Unknown,
}

impl LanguageKind {
    pub fn from_path(path: &str) -> Self {
        let lower = path.to_lowercase();
        if lower.ends_with(".rs") {
            Self::Rust
        } else if lower.ends_with(".tsx") {
            Self::Tsx
        } else if lower.ends_with(".ts") {
            Self::TypeScript
        } else if lower.ends_with(".js") || lower.ends_with(".jsx") || lower.ends_with(".mjs") {
            Self::JavaScript
        } else if lower.ends_with(".py") {
            Self::Python
        } else if lower.ends_with(".c") || lower.ends_with(".h") {
            Self::C
        } else {
            Self::Unknown
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Rust => "rust",
            Self::TypeScript => "typescript",
            Self::Tsx => "tsx",
            Self::JavaScript => "javascript",
            Self::Python => "python",
            Self::C => "c",
            Self::Unknown => "unknown",
        }
    }
}

/// Extracted code symbol from a Tree-sitter AST.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AstSymbol {
    pub kind: String,
    pub name: String,
    pub signature: String,
    pub start_line: usize,
    pub end_line: usize,
}

/// Dependency or import edge extracted from source imports/includes.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AstEdge {
    pub target_specifier: String,
    pub kind: String,
}

/// Parse result for a single source file.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParsedFile {
    pub language: LanguageKind,
    pub symbols: Vec<AstSymbol>,
    pub edges: Vec<AstEdge>,
}

/// Parses a file using native C Tree-sitter grammars and extracts symbols and import edges.
pub fn parse_source(path: &str, source: &str) -> Result<ParsedFile> {
    let language = LanguageKind::from_path(path);
    if language == LanguageKind::Unknown {
        return Ok(ParsedFile {
            language,
            symbols: Vec::new(),
            edges: Vec::new(),
        });
    }

    let mut parser = Parser::new();
    let ts_lang: tree_sitter::Language = match language {
        LanguageKind::Rust => tree_sitter_rust::LANGUAGE.into(),
        LanguageKind::TypeScript | LanguageKind::JavaScript => {
            tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into()
        }
        LanguageKind::Tsx => tree_sitter_typescript::LANGUAGE_TSX.into(),
        LanguageKind::Python => tree_sitter_python::LANGUAGE.into(),
        LanguageKind::C => tree_sitter_c::LANGUAGE.into(),
        LanguageKind::Unknown => unreachable!(),
    };

    parser
        .set_language(&ts_lang)
        .map_err(|e| IncodeError::Index(format!("failed to load tree-sitter grammar: {e}")))?;

    let tree = parser
        .parse(source, None)
        .ok_or_else(|| IncodeError::Index(format!("tree-sitter failed to parse {path}")))?;

    let mut symbols = Vec::new();
    let mut edges = Vec::new();
    collect_nodes(language, tree.root_node(), source.as_bytes(), &mut symbols, &mut edges);

    Ok(ParsedFile {
        language,
        symbols,
        edges,
    })
}

fn collect_nodes(
    lang: LanguageKind,
    node: Node<'_>,
    src: &[u8],
    symbols: &mut Vec<AstSymbol>,
    edges: &mut Vec<AstEdge>,
) {
    let kind = node.kind();
    match lang {
        LanguageKind::Rust => match kind {
            "function_item" | "struct_item" | "enum_item" | "trait_item" | "mod_item" => {
                if let Some(name) = child_text_by_field(node, "name", src) {
                    push_symbol(symbols, trim_rust_kind(kind), name, node, src);
                }
            }
            "impl_item" => {
                if let Some(ty) = child_text_by_field(node, "type", src) {
                    push_symbol(symbols, "impl", ty, node, src);
                }
            }
            "use_declaration" => {
                if let Ok(text) = node.utf8_text(src) {
                    edges.push(AstEdge {
                        target_specifier: first_line_trimmed(text),
                        kind: "use".into(),
                    });
                }
            }
            _ => {}
        },
        LanguageKind::TypeScript | LanguageKind::Tsx | LanguageKind::JavaScript => match kind {
            "function_declaration"
            | "class_declaration"
            | "interface_declaration"
            | "type_alias_declaration"
            | "enum_declaration"
            | "method_definition" => {
                if let Some(name) = child_text_by_field(node, "name", src) {
                    push_symbol(symbols, trim_ts_kind(kind), name, node, src);
                }
            }
            "import_statement" => {
                if let Ok(text) = node.utf8_text(src) {
                    edges.push(AstEdge {
                        target_specifier: first_line_trimmed(text),
                        kind: "import".into(),
                    });
                }
            }
            _ => {}
        },
        LanguageKind::Python => match kind {
            "function_definition" => {
                if let Some(name) = child_text_by_field(node, "name", src) {
                    push_symbol(symbols, "function", name, node, src);
                }
            }
            "class_definition" => {
                if let Some(name) = child_text_by_field(node, "name", src) {
                    push_symbol(symbols, "class", name, node, src);
                }
            }
            "import_statement" | "import_from_statement" => {
                if let Ok(text) = node.utf8_text(src) {
                    edges.push(AstEdge {
                        target_specifier: first_line_trimmed(text),
                        kind: "import".into(),
                    });
                }
            }
            _ => {}
        },
        LanguageKind::C => match kind {
            "function_definition" => {
                if let Some(decl) = node.child_by_field_name("declarator")
                    && let Some(ident) = find_first_identifier(decl, src)
                {
                    push_symbol(symbols, "function", ident, node, src);
                }
            }
            "struct_specifier" | "enum_specifier" => {
                if let Some(name) = child_text_by_field(node, "name", src) {
                    push_symbol(symbols, trim_c_kind(kind), name, node, src);
                }
            }
            "preproc_include" => {
                if let Ok(text) = node.utf8_text(src) {
                    edges.push(AstEdge {
                        target_specifier: first_line_trimmed(text),
                        kind: "include".into(),
                    });
                }
            }
            _ => {}
        },
        LanguageKind::Unknown => {}
    }

    let mut cursor = node.walk();
    for child in node.children(&mut cursor) {
        collect_nodes(lang, child, src, symbols, edges);
    }
}

fn push_symbol(
    out: &mut Vec<AstSymbol>,
    kind: &str,
    name: String,
    node: Node<'_>,
    src: &[u8],
) {
    let sig = node
        .utf8_text(src)
        .map(first_line_trimmed)
        .unwrap_or_else(|_| name.clone());
    out.push(AstSymbol {
        kind: kind.to_string(),
        name,
        signature: sig,
        start_line: node.start_position().row + 1,
        end_line: node.end_position().row + 1,
    });
}

fn child_text_by_field(node: Node<'_>, field: &str, src: &[u8]) -> Option<String> {
    node.child_by_field_name(field)
        .and_then(|n| n.utf8_text(src).ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn find_first_identifier(node: Node<'_>, src: &[u8]) -> Option<String> {
    if node.kind() == "identifier" {
        return node.utf8_text(src).ok().map(|s| s.trim().to_string());
    }
    let mut cursor = node.walk();
    for child in node.children(&mut cursor) {
        if let Some(found) = find_first_identifier(child, src) {
            return Some(found);
        }
    }
    None
}

fn first_line_trimmed(text: &str) -> String {
    text.lines()
        .next()
        .unwrap_or("")
        .trim()
        .chars()
        .take(180)
        .collect()
}

fn trim_rust_kind(kind: &str) -> &str {
    kind.strip_suffix("_item").unwrap_or(kind)
}

fn trim_ts_kind(kind: &str) -> &str {
    kind.strip_suffix("_declaration")
        .or_else(|| kind.strip_suffix("_definition"))
        .unwrap_or(kind)
}

fn trim_c_kind(kind: &str) -> &str {
    kind.strip_suffix("_specifier").unwrap_or(kind)
}
