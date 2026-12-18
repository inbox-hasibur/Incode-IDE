use incode_core::{IncodeError, Result};
use reqwest::{RequestBuilder, Response, StatusCode};
use std::time::Duration;

const MAX_ATTEMPTS: usize = 3;

/// Executes an HTTP request factory with bounded exponential backoff on HTTP 429/503 responses.
pub async fn send_with_backoff<F>(provider: &str, mut build_req: F) -> Result<Response>
where
    F: FnMut() -> RequestBuilder,
{
    for attempt in 0..MAX_ATTEMPTS {
        match build_req().send().await {
            Ok(resp) => {
                let status = resp.status();
                if status.is_success() {
                    return Ok(resp);
                }

                let retryable = matches!(
                    status,
                    StatusCode::TOO_MANY_REQUESTS
                        | StatusCode::BAD_GATEWAY
                        | StatusCode::SERVICE_UNAVAILABLE
                        | StatusCode::GATEWAY_TIMEOUT
                );

                if retryable && attempt + 1 < MAX_ATTEMPTS {
                    let wait = parse_retry_after(&resp).unwrap_or_else(|| {
                        Duration::from_millis(150u64.saturating_mul(1u64 << attempt))
                    });
                    tokio::time::sleep(wait).await;
                    continue;
                }

                let err_body = resp.text().await.unwrap_or_default();
                let hint = if status == StatusCode::TOO_MANY_REQUESTS {
                    " (rate limit reached; wait briefly or Brain Swap to OpenRouter / GGUF)"
                } else if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
                    " (verify API key in Keys settings)"
                } else {
                    ""
                };
                return Err(IncodeError::Provider {
                    provider: provider.to_string(),
                    message: format!("HTTP {status}{hint}: {err_body}"),
                });
            }
            Err(err) => {
                if attempt + 1 < MAX_ATTEMPTS {
                    let wait = Duration::from_millis(150u64.saturating_mul(1u64 << attempt));
                    tokio::time::sleep(wait).await;
                    continue;
                }
                return Err(IncodeError::Provider {
                    provider: provider.to_string(),
                    message: err.to_string(),
                });
            }
        }
    }

    Err(IncodeError::Provider {
        provider: provider.to_string(),
        message: "request exhausted retry attempts".into(),
    })
}

fn parse_retry_after(resp: &Response) -> Option<Duration> {
    let raw = resp.headers().get("retry-after")?.to_str().ok()?.trim();
    let secs = raw.parse::<u64>().ok()?;
    if secs == 0 {
        Some(Duration::from_millis(10))
    } else {
        Some(Duration::from_secs(secs.min(5)))
    }
}
