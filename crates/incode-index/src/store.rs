use crate::parser::{AstEdge, AstSymbol, parse_source};
use crate::vector::{cosine_similarity, decode_f32_le, embed_text, encode_f32_le};
use async_trait::async_trait;
use chrono::Utc;
use incode_core::{IncodeError, Result, SymbolLookup, VfsProvider, sha256_hex};
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::sync::{Arc, Mutex};

/// Indexed symbol row returned to the UI or agent.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IndexedSymbol {
    pub file_path: String,
    pub kind: String,
    pub name: String,
    pub signature: String,
    pub start_line: usize,
    pub end_line: usize,
}

/// Summary statistics for the indexed codebase.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct IndexStats {
    pub files_indexed: usize,
    pub files_skipped: usize,
    pub total_files: usize,
    pub total_symbols: usize,
    pub total_edges: usize,
}

/// SQLite-backed AST symbol, dependency edge, and vector-chunk store (`symbol_index.db`).
#[derive(Clone)]
pub struct IndexStore {
    conn: Arc<Mutex<Connection>>,
}

impl IndexStore {
    /// Opens or initializes an on-disk `symbol_index.db` file.
    pub fn open_file(path: impl AsRef<Path>) -> Result<Self> {
        if let Some(parent) = path.as_ref().parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path).map_err(|e| IncodeError::Index(e.to_string()))?;
        Self::init_conn(conn)
    }

    /// Opens an in-memory SQLite database (used in Direct GitHub RAM Mode).
    pub fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory().map_err(|e| IncodeError::Index(e.to_string()))?;
        Self::init_conn(conn)
    }

    fn init_conn(conn: Connection) -> Result<Self> {
        conn.execute_batch(
            r#"
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS files (
                path TEXT PRIMARY KEY,
                sha256 TEXT NOT NULL,
                language TEXT NOT NULL,
                line_count INTEGER NOT NULL,
                indexed_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS symbols (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                file_path TEXT NOT NULL REFERENCES files(path) ON DELETE CASCADE,
                kind TEXT NOT NULL,
                name TEXT NOT NULL,
                signature TEXT NOT NULL,
                start_line INTEGER NOT NULL,
                end_line INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_symbols_name ON symbols(name);
            CREATE INDEX IF NOT EXISTS idx_symbols_file ON symbols(file_path);

            CREATE TABLE IF NOT EXISTS edges (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                source_path TEXT NOT NULL REFERENCES files(path) ON DELETE CASCADE,
                target_specifier TEXT NOT NULL,
                kind TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS vec_chunks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                file_path TEXT NOT NULL REFERENCES files(path) ON DELETE CASCADE,
                symbol_name TEXT NOT NULL,
                start_line INTEGER NOT NULL,
                end_line INTEGER NOT NULL,
                content TEXT NOT NULL,
                embedding BLOB
            );
            "#,
        )
        .map_err(|e| IncodeError::Index(e.to_string()))?;

        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    /// Incrementally indexes a single file if its content SHA-256 changed. Returns `true` if re-parsed.
    pub fn index_file(&self, path: &str, source: &str) -> Result<bool> {
        let hash = sha256_hex(source);
        {
            let conn = self.conn.lock().map_err(|e| IncodeError::Index(e.to_string()))?;
            let existing_hash: Option<String> = conn
                .query_row(
                    "SELECT sha256 FROM files WHERE path = ?1",
                    params![path],
                    |row| row.get(0),
                )
                .ok();
            if existing_hash.as_deref() == Some(&hash) {
                return Ok(false);
            }
        }

        let parsed = parse_source(path, source)?;
        let line_count = source.lines().count() as i64;
        let now = Utc::now().to_rfc3339();
        let lines: Vec<&str> = source.lines().collect();

        let mut conn = self.conn.lock().map_err(|e| IncodeError::Index(e.to_string()))?;
        let tx = conn
            .transaction()
            .map_err(|e| IncodeError::Index(e.to_string()))?;

        tx.execute("DELETE FROM files WHERE path = ?1", params![path])
            .map_err(|e| IncodeError::Index(e.to_string()))?;
        tx.execute(
            "INSERT INTO files (path, sha256, language, line_count, indexed_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![path, hash, parsed.language.as_str(), line_count, now],
        )
        .map_err(|e| IncodeError::Index(e.to_string()))?;

        {
            let mut sym_stmt = tx
                .prepare(
                    "INSERT INTO symbols (file_path, kind, name, signature, start_line, end_line) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                )
                .map_err(|e| IncodeError::Index(e.to_string()))?;
            let mut chunk_stmt = tx
                .prepare(
                    "INSERT INTO vec_chunks (file_path, symbol_name, start_line, end_line, content, embedding) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                )
                .map_err(|e| IncodeError::Index(e.to_string()))?;

            for sym in &parsed.symbols {
                sym_stmt
                    .execute(params![
                        path,
                        sym.kind,
                        sym.name,
                        sym.signature,
                        sym.start_line as i64,
                        sym.end_line as i64
                    ])
                    .map_err(|e| IncodeError::Index(e.to_string()))?;

                let chunk_text = slice_chunk(&lines, sym.start_line, sym.end_line);
                let embed_input = format!("{path} {} {}", sym.name, chunk_text);
                let embed_blob = encode_f32_le(&embed_text(&embed_input));
                chunk_stmt
                    .execute(params![
                        path,
                        sym.name,
                        sym.start_line as i64,
                        sym.end_line as i64,
                        chunk_text,
                        embed_blob
                    ])
                    .map_err(|e| IncodeError::Index(e.to_string()))?;
            }
        }

        {
            let mut edge_stmt = tx
                .prepare(
                    "INSERT INTO edges (source_path, target_specifier, kind) VALUES (?1, ?2, ?3)",
                )
                .map_err(|e| IncodeError::Index(e.to_string()))?;
            for edge in &parsed.edges {
                edge_stmt
                    .execute(params![path, edge.target_specifier, edge.kind])
                    .map_err(|e| IncodeError::Index(e.to_string()))?;
            }
        }

        tx.commit().map_err(|e| IncodeError::Index(e.to_string()))?;
        Ok(true)
    }

    /// Incrementally indexes all currently loaded files in a `VfsProvider`.
    pub async fn index_vfs(&self, vfs: &dyn VfsProvider) -> Result<IndexStats> {
        let entries = vfs.list_files().await?;
        let mut files_indexed = 0usize;
        let mut files_skipped = 0usize;

        for entry in entries {
            if !entry.loaded || entry.size > 512 * 1024 {
                files_skipped += 1;
                continue;
            }
            let Ok(content) = vfs.read_file(&entry.path).await else {
                files_skipped += 1;
                continue;
            };
            if self.index_file(&entry.path, &content)? {
                files_indexed += 1;
            } else {
                files_skipped += 1;
            }
        }

        let mut stats = self.stats()?;
        stats.files_indexed = files_indexed;
        stats.files_skipped = files_skipped;
        Ok(stats)
    }

    pub fn stats(&self) -> Result<IndexStats> {
        let conn = self.conn.lock().map_err(|e| IncodeError::Index(e.to_string()))?;
        let total_files: i64 = conn
            .query_row("SELECT COUNT(*) FROM files", [], |r| r.get(0))
            .unwrap_or(0);
        let total_symbols: i64 = conn
            .query_row("SELECT COUNT(*) FROM symbols", [], |r| r.get(0))
            .unwrap_or(0);
        let total_edges: i64 = conn
            .query_row("SELECT COUNT(*) FROM edges", [], |r| r.get(0))
            .unwrap_or(0);
        Ok(IndexStats {
            files_indexed: 0,
            files_skipped: 0,
            total_files: total_files as usize,
            total_symbols: total_symbols as usize,
            total_edges: total_edges as usize,
        })
    }

    /// Searches AST symbols by name or signature substring.
    pub fn search_symbols_sync(&self, query: &str, limit: usize) -> Result<Vec<IndexedSymbol>> {
        let q = query.trim();
        let conn = self.conn.lock().map_err(|e| IncodeError::Index(e.to_string()))?;
        let like_pattern = format!("%{q}%");
        let prefix_pattern = format!("{q}%");

        let mut stmt = conn
            .prepare(
                r#"
                SELECT file_path, kind, name, signature, start_line, end_line
                FROM symbols
                WHERE (?1 = '' OR name LIKE ?2 OR signature LIKE ?2)
                ORDER BY
                    CASE
                        WHEN name = ?1 THEN 0
                        WHEN name LIKE ?3 THEN 1
                        ELSE 2
                    END,
                    file_path ASC,
                    start_line ASC
                LIMIT ?4
                "#,
            )
            .map_err(|e| IncodeError::Index(e.to_string()))?;

        let rows = stmt
            .query_map(
                params![q, like_pattern, prefix_pattern, limit.max(1) as i64],
                |row| {
                    Ok(IndexedSymbol {
                        file_path: row.get(0)?,
                        kind: row.get(1)?,
                        name: row.get(2)?,
                        signature: row.get(3)?,
                        start_line: row.get::<_, i64>(4)? as usize,
                        end_line: row.get::<_, i64>(5)? as usize,
                    })
                },
            )
            .map_err(|e| IncodeError::Index(e.to_string()))?;

        let mut results = Vec::new();
        for row in rows {
            results.push(row.map_err(|e| IncodeError::Index(e.to_string()))?);
        }
        Ok(results)
    }

    /// Lists all symbols extracted for a specific workspace file.
    pub fn symbols_for_file(&self, file_path: &str) -> Result<Vec<AstSymbol>> {
        let conn = self.conn.lock().map_err(|e| IncodeError::Index(e.to_string()))?;
        let mut stmt = conn
            .prepare(
                "SELECT kind, name, signature, start_line, end_line FROM symbols WHERE file_path = ?1 ORDER BY start_line ASC",
            )
            .map_err(|e| IncodeError::Index(e.to_string()))?;
        let rows = stmt
            .query_map(params![file_path], |row| {
                Ok(AstSymbol {
                    kind: row.get(0)?,
                    name: row.get(1)?,
                    signature: row.get(2)?,
                    start_line: row.get::<_, i64>(3)? as usize,
                    end_line: row.get::<_, i64>(4)? as usize,
                })
            })
            .map_err(|e| IncodeError::Index(e.to_string()))?;

        let mut out = Vec::new();
        for r in rows {
            out.push(r.map_err(|e| IncodeError::Index(e.to_string()))?);
        }
        Ok(out)
    }

    /// Lists import/include dependency edges extracted for a specific workspace file.
    pub fn edges_for_file(&self, file_path: &str) -> Result<Vec<AstEdge>> {
        let conn = self.conn.lock().map_err(|e| IncodeError::Index(e.to_string()))?;
        let mut stmt = conn
            .prepare(
                "SELECT target_specifier, kind FROM edges WHERE source_path = ?1 ORDER BY id ASC",
            )
            .map_err(|e| IncodeError::Index(e.to_string()))?;
        let rows = stmt
            .query_map(params![file_path], |row| {
                Ok(AstEdge {
                    target_specifier: row.get(0)?,
                    kind: row.get(1)?,
                })
            })
            .map_err(|e| IncodeError::Index(e.to_string()))?;

        let mut out = Vec::new();
        for r in rows {
            out.push(r.map_err(|e| IncodeError::Index(e.to_string()))?);
        }
        Ok(out)
    }

    /// Generates a concise project architecture map for `.agent-context/architecture.md`.
    pub fn generate_architecture_summary(&self, workspace_name: &str) -> Result<String> {
        let mut files = Vec::new();
        let mut lang_counts: BTreeMap<String, usize> = BTreeMap::new();
        {
            let conn = self.conn.lock().map_err(|e| IncodeError::Index(e.to_string()))?;
            let mut file_stmt = conn
                .prepare("SELECT path, language, line_count FROM files ORDER BY path ASC LIMIT 80")
                .map_err(|e| IncodeError::Index(e.to_string()))?;
            let file_rows = file_stmt
                .query_map([], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, i64>(2)?,
                    ))
                })
                .map_err(|e| IncodeError::Index(e.to_string()))?;

            for row in file_rows {
                let (path, lang, lines) = row.map_err(|e| IncodeError::Index(e.to_string()))?;
                *lang_counts.entry(lang.clone()).or_default() += 1;
                files.push((path, lang, lines));
            }
        }

        let top_symbols = self.search_symbols_sync("", 40)?;
        let mut md = format!("# Workspace Map: {workspace_name}\n\n## Indexed Languages\n");
        for (lang, count) in &lang_counts {
            md.push_str(&format!("- `{lang}`: {count} files\n"));
        }
        md.push_str("\n## Files\n");
        for (path, lang, lines) in &files {
            md.push_str(&format!("- `{path}` ({lang}, {lines} lines)\n"));
        }
        if !top_symbols.is_empty() {
            md.push_str("\n## Key AST Symbols\n");
            for sym in top_symbols {
                md.push_str(&format!(
                    "- `{}:{}` [{}] `{}`\n",
                    sym.file_path, sym.start_line, sym.kind, sym.name
                ));
            }
        }
        Ok(md)
    }

    /// Hybrid AST + vector cosine retrieval using Reciprocal Rank Fusion (RRF).
    pub fn search_hybrid(&self, query: &str, limit: usize) -> Result<Vec<IndexedSymbol>> {
        let q = query.trim();
        let cap = limit.max(1);
        let lexical = self.search_symbols_sync(q, cap * 2)?;
        if q.is_empty() {
            return Ok(lexical.into_iter().take(cap).collect());
        }

        let q_vec = embed_text(q);
        let mut vector_candidates: Vec<(f32, IndexedSymbol)> = Vec::new();
        {
            let conn = self.conn.lock().map_err(|e| IncodeError::Index(e.to_string()))?;
            let mut stmt = conn
                .prepare(
                    "SELECT file_path, symbol_name, start_line, end_line, content, embedding FROM vec_chunks WHERE embedding IS NOT NULL",
                )
                .map_err(|e| IncodeError::Index(e.to_string()))?;
            let rows = stmt
                .query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, i64>(2)? as usize,
                        row.get::<_, i64>(3)? as usize,
                        row.get::<_, String>(4)?,
                        row.get::<_, Vec<u8>>(5)?,
                    ))
                })
                .map_err(|e| IncodeError::Index(e.to_string()))?;

            for row in rows {
                let (file_path, symbol_name, start_line, end_line, content, blob) =
                    row.map_err(|e| IncodeError::Index(e.to_string()))?;
                let vec = decode_f32_le(&blob);
                let score = cosine_similarity(&q_vec, &vec);
                if score > 0.12 {
                    let sig = content
                        .lines()
                        .next()
                        .unwrap_or(&symbol_name)
                        .trim()
                        .chars()
                        .take(160)
                        .collect();
                    vector_candidates.push((
                        score,
                        IndexedSymbol {
                            file_path,
                            kind: "semantic".into(),
                            name: symbol_name,
                            signature: sig,
                            start_line,
                            end_line,
                        },
                    ));
                }
            }
        }

        vector_candidates.sort_by(|a, b| b.0.total_cmp(&a.0));

        // Fuse exact lexical rank and semantic rank via RRF (k = 60)
        const K: f32 = 60.0;
        let mut fused: HashMap<(String, String, usize), (f32, IndexedSymbol)> = HashMap::new();
        for (rank, sym) in lexical.into_iter().enumerate() {
            let key = (sym.file_path.clone(), sym.name.clone(), sym.start_line);
            let rrf = 1.0 / (K + rank as f32 + 1.0);
            fused
                .entry(key)
                .and_modify(|(s, _)| *s += rrf)
                .or_insert((rrf, sym));
        }
        for (rank, (_, sym)) in vector_candidates.into_iter().take(cap * 2).enumerate() {
            let key = (sym.file_path.clone(), sym.name.clone(), sym.start_line);
            let rrf = 0.85 / (K + rank as f32 + 1.0);
            fused
                .entry(key)
                .and_modify(|(s, _)| *s += rrf)
                .or_insert((rrf, sym));
        }

        let mut ranked: Vec<(f32, IndexedSymbol)> = fused.into_values().collect();
        ranked.sort_by(|a, b| b.0.total_cmp(&a.0));
        Ok(ranked.into_iter().take(cap).map(|(_, s)| s).collect())
    }
}

#[async_trait]
impl SymbolLookup for IndexStore {
    async fn search_symbols(&self, query: &str, limit: usize) -> Result<Vec<String>> {
        let store = self.clone();
        let q = query.to_string();
        tokio::task::spawn_blocking(move || {
            let hits = store.search_hybrid(&q, limit)?;
            Ok(hits
                .into_iter()
                .map(|s| {
                    format!(
                        "{}:{}-{} [{}] {} — {}",
                        s.file_path, s.start_line, s.end_line, s.kind, s.name, s.signature
                    )
                })
                .collect())
        })
        .await
        .map_err(|e| IncodeError::Index(e.to_string()))?
    }

    async fn file_dependencies(&self, path: &str) -> Result<Vec<String>> {
        let store = self.clone();
        let p = path.to_string();
        tokio::task::spawn_blocking(move || {
            let edges = store.edges_for_file(&p)?;
            Ok(edges
                .into_iter()
                .map(|e| format!("[{}] {}", e.kind, e.target_specifier))
                .collect())
        })
        .await
        .map_err(|e| IncodeError::Index(e.to_string()))?
    }
}

fn slice_chunk(lines: &[&str], start_line: usize, end_line: usize) -> String {
    if lines.is_empty() {
        return String::new();
    }
    let start = start_line.saturating_sub(1).min(lines.len() - 1);
    let end = end_line.min(lines.len()).min(start + 60);
    lines[start..end].join("\n")
}
