use incode_core::{IncodeError, Result};
use reqwest::{Client, header};
use serde::{Deserialize, Serialize};
use serde_json::json;

/// Response returned when initiating GitHub OAuth Device Flow (`POST /login/device/code`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceFlowStart {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
    pub interval: u64,
}

/// Polling state returned by `POST /login/oauth/access_token`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum OAuthPollResult {
    Pending,
    SlowDown { interval: Option<u64> },
    Authorized { access_token: String, token_type: String, scope: String },
    Expired,
    Denied { error_description: String },
}

#[derive(Debug, Deserialize)]
struct AccessTokenApiResp {
    access_token: Option<String>,
    token_type: Option<String>,
    scope: Option<String>,
    error: Option<String>,
    error_description: Option<String>,
    interval: Option<u64>,
}

/// GitHub OAuth Device Flow client for frictionless mobile login without embedded client secrets.
#[derive(Clone)]
pub struct GitHubDeviceFlowClient {
    http: Client,
    oauth_base: String,
}

impl GitHubDeviceFlowClient {
    pub fn new() -> Result<Self> {
        Self::with_base_url("https://github.com")
    }

    pub fn with_base_url(oauth_base: impl Into<String>) -> Result<Self> {
        let mut headers = header::HeaderMap::new();
        headers.insert(
            header::USER_AGENT,
            header::HeaderValue::from_static("Incode-IDE/0.1"),
        );
        headers.insert(
            header::ACCEPT,
            header::HeaderValue::from_static("application/json"),
        );
        let http = Client::builder()
            .default_headers(headers)
            .build()
            .map_err(|e| IncodeError::Git(format!("failed to build OAuth client: {e}")))?;

        Ok(Self {
            http,
            oauth_base: oauth_base.into().trim_end_matches('/').to_string(),
        })
    }

    pub async fn start_device_flow(
        &self,
        client_id: &str,
        scope: &str,
    ) -> Result<DeviceFlowStart> {
        let id = client_id.trim();
        if id.is_empty() {
            return Err(IncodeError::Git("GitHub OAuth Client ID is required".into()));
        }
        let url = format!("{}/login/device/code", self.oauth_base);
        let resp = self
            .http
            .post(url)
            .json(&json!({ "client_id": id, "scope": scope }))
            .send()
            .await
            .map_err(|e| IncodeError::Git(format!("GitHub OAuth request failed: {e}")))?;

        if !resp.status().is_success() {
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            return Err(IncodeError::Git(format!("OAuth start HTTP {status}: {text}")));
        }

        resp.json::<DeviceFlowStart>()
            .await
            .map_err(|e| IncodeError::Git(format!("invalid OAuth device response: {e}")))
    }

    pub async fn poll_access_token(
        &self,
        client_id: &str,
        device_code: &str,
    ) -> Result<OAuthPollResult> {
        let url = format!("{}/login/oauth/access_token", self.oauth_base);
        let resp = self
            .http
            .post(url)
            .json(&json!({
                "client_id": client_id.trim(),
                "device_code": device_code.trim(),
                "grant_type": "urn:ietf:params:oauth:grant-type:device_code"
            }))
            .send()
            .await
            .map_err(|e| IncodeError::Git(format!("GitHub OAuth poll failed: {e}")))?;

        if !resp.status().is_success() {
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            return Err(IncodeError::Git(format!("OAuth poll HTTP {status}: {text}")));
        }

        let body: AccessTokenApiResp = resp
            .json()
            .await
            .map_err(|e| IncodeError::Git(format!("invalid OAuth poll response: {e}")))?;

        if let Some(token) = body.access_token {
            return Ok(OAuthPollResult::Authorized {
                access_token: token,
                token_type: body.token_type.unwrap_or_else(|| "bearer".into()),
                scope: body.scope.unwrap_or_default(),
            });
        }

        match body.error.as_deref() {
            Some("authorization_pending") => Ok(OAuthPollResult::Pending),
            Some("slow_down") => Ok(OAuthPollResult::SlowDown {
                interval: body.interval,
            }),
            Some("expired_token") => Ok(OAuthPollResult::Expired),
            Some(other) => Ok(OAuthPollResult::Denied {
                error_description: body
                    .error_description
                    .unwrap_or_else(|| other.to_string()),
            }),
            None => Err(IncodeError::Git("unexpected empty OAuth response".into())),
        }
    }
}
