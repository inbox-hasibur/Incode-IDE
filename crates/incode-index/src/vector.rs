/// Fixed dimensionality for local semantic code embeddings stored in `vec_chunks.embedding`.
pub const EMBEDDING_DIM: usize = 128;

/// Computes an L2-normalized 128-dimensional semantic feature-hashing vector
/// over identifier subwords (snake_case / camelCase) and character trigrams.
pub fn embed_text(text: &str) -> Vec<f32> {
    let mut vec = vec![0.0_f32; EMBEDDING_DIM];
    let tokens = tokenize_code_identifiers(text);
    if tokens.is_empty() {
        return vec;
    }

    for tok in &tokens {
        let idx = fnv1a_hash(tok.as_bytes()) as usize % EMBEDDING_DIM;
        let sign = if (fnv1a_hash(tok.as_bytes()) >> 32) & 1 == 0 {
            1.0_f32
        } else {
            -1.0_f32
        };
        vec[idx] += sign * 1.5;

        // Character trigrams give fuzzy tolerance for partial identifier matches.
        let chars: Vec<char> = tok.chars().collect();
        for win in chars.windows(3) {
            let tri: String = win.iter().collect();
            let h = fnv1a_hash(tri.as_bytes());
            let tidx = (h as usize) % EMBEDDING_DIM;
            let tsign = if (h >> 33) & 1 == 0 { 0.5_f32 } else { -0.5_f32 };
            vec[tidx] += tsign;
        }
    }

    l2_normalize(&mut vec);
    vec
}

/// Encodes `f32` embedding values as little-endian bytes (`sqlite-vec` compatible float32 BLOB).
pub fn encode_f32_le(values: &[f32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(values.len() * 4);
    for &v in values {
        out.extend_from_slice(&v.to_le_bytes());
    }
    out
}

/// Decodes little-endian float32 BLOB bytes back into a vector.
pub fn decode_f32_le(bytes: &[u8]) -> Vec<f32> {
    bytes
        .chunks_exact(4)
        .map(|chunk| f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]))
        .collect()
}

/// Computes cosine similarity assuming unit-normalized vectors (falls back safely if unnormalized).
pub fn cosine_similarity(a: &[f32], b: &[f32]) -> f32 {
    if a.len() != b.len() || a.is_empty() {
        return 0.0;
    }
    let mut dot = 0.0_f32;
    let mut na = 0.0_f32;
    let mut nb = 0.0_f32;
    for (&x, &y) in a.iter().zip(b.iter()) {
        dot += x * y;
        na += x * x;
        nb += y * y;
    }
    let denom = (na * nb).sqrt();
    if denom <= 1e-8 { 0.0 } else { dot / denom }
}

fn tokenize_code_identifiers(input: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();

    for ch in input.chars() {
        if ch.is_ascii_alphanumeric() {
            if ch.is_ascii_uppercase() && !current.is_empty() {
                tokens.push(current.to_lowercase());
                current.clear();
            }
            current.push(ch);
        } else if !current.is_empty() {
            tokens.push(current.to_lowercase());
            current.clear();
        }
    }
    if !current.is_empty() {
        tokens.push(current.to_lowercase());
    }
    tokens.into_iter().filter(|t| t.len() >= 2).collect()
}

fn l2_normalize(vec: &mut [f32]) {
    let norm: f32 = vec.iter().map(|v| v * v).sum::<f32>().sqrt();
    if norm > 1e-8 {
        for v in vec.iter_mut() {
            *v /= norm;
        }
    }
}

fn fnv1a_hash(bytes: &[u8]) -> u64 {
    let mut hash = 0xcbf29ce484222325_u64;
    for &b in bytes {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}
