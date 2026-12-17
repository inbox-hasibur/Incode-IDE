use crate::error::{IncodeError, Result};
use serde::{Deserialize, Serialize};
use similar::{ChangeTag, TextDiff};

/// Summary and unified patch output between original and modified file contents.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiffReport {
    pub path: String,
    pub unified_diff: String,
    pub additions: usize,
    pub deletions: usize,
}

/// Computes a unified diff with line addition/deletion statistics.
pub fn compute_diff(path: &str, original: &str, modified: &str) -> DiffReport {
    let diff = TextDiff::from_lines(original, modified);
    let mut additions = 0usize;
    let mut deletions = 0usize;

    for change in diff.iter_all_changes() {
        match change.tag() {
            ChangeTag::Insert => additions += 1,
            ChangeTag::Delete => deletions += 1,
            ChangeTag::Equal => {}
        }
    }

    let unified_diff = diff
        .unified_diff()
        .context_radius(3)
        .header(&format!("a/{path}"), &format!("b/{path}"))
        .to_string();

    DiffReport {
        path: path.to_string(),
        unified_diff,
        additions,
        deletions,
    }
}

/// Applies an exact search-and-replace edit unambiguously.
/// Fails if `search` does not match or matches multiple sites when `replace_all` is false.
pub fn apply_search_replace(
    content: &str,
    search: &str,
    replace: &str,
    replace_all: bool,
) -> Result<String> {
    if search.is_empty() {
        return Err(IncodeError::DiffConflict(
            "search block cannot be empty".into(),
        ));
    }

    let matches: Vec<_> = content.match_indices(search).collect();
    if matches.is_empty() {
        return Err(IncodeError::DiffConflict(
            "target search block was not found in file".into(),
        ));
    }
    if !replace_all && matches.len() > 1 {
        return Err(IncodeError::DiffConflict(format!(
            "target search block matched {} places; include more surrounding context",
            matches.len()
        )));
    }

    if replace_all {
        Ok(content.replace(search, replace))
    } else {
        Ok(content.replacen(search, replace, 1))
    }
}
