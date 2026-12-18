use axum::{Router, body::Body, http::Response, routing::{get, post}};
use incode_core::{AgentModel, ChatMessage, CompletionRequest, ModelStreamEvent, canonical_tools};
use incode_providers::{
    CliSubprocessProvider, FallbackToolParser, GeminiProvider, GgufModelManager,
    OpenAiCompatProvider, ProviderRegistry,
};
use sha2::{Digest, Sha256};
use tokio::net::TcpListener;
use tokio::sync::mpsc;

#[test]
fn fallback_tool_parser_extracts_xml_tool_calls() {
    let raw = "Let me check the file first.\n<tool_call>{\"name\":\"read_file\",\"arguments\":{\"path\":\"src/lib.rs\"}}</tool_call>\nDone.";
    let (clean, calls) = FallbackToolParser::extract(raw);
    assert!(!clean.contains("<tool_call>"));
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0].name, "read_file");
    assert_eq!(calls[0].arguments["path"], "src/lib.rs");
}

#[tokio::test]
async fn gemini_and_openrouter_sse_streaming_and_tool_calls() {
    let app = Router::new()
        .route(
            "/v1beta/models/{model_action}",
            post(|| async {
                let sse = concat!(
                    "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"Checking \"},{\"functionCall\":{\"name\":\"read_file\",\"args\":{\"path\":\"Cargo.toml\"}}}]}}]}\n\n",
                    "data: {\"usageMetadata\":{\"promptTokenCount\":42,\"candidatesTokenCount\":12}}\n\n"
                );
                Response::builder()
                    .header("content-type", "text/event-stream")
                    .body(Body::from(sse))
                    .unwrap()
            }),
        )
        .route(
            "/v1/chat/completions",
            post(|| async {
                let sse = concat!(
                    "data: {\"choices\":[{\"delta\":{\"reasoning\":\"Thinking...\",\"content\":\"Hello \"}}]}\n\n",
                    "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call_abc\",\"function\":{\"name\":\"list_dir\",\"arguments\":\"{\\\"prefix\\\":\\\"crates\\\"}\"}}]}}]}\n\n",
                    "data: [DONE]\n\n"
                );
                Response::builder()
                    .header("content-type", "text/event-stream")
                    .body(Body::from(sse))
                    .unwrap()
            }),
        );

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    let base = format!("http://{addr}");

    // 1. Test GeminiProvider
    let gemini = GeminiProvider::with_base_url(&base, "fake-key", "gemini-2.5-flash").unwrap();
    let req = CompletionRequest {
        system_prompt: "sys".into(),
        messages: vec![ChatMessage::user("hi")],
        tools: canonical_tools(false),
        max_tokens: None,
        temperature: None,
    };
    let (tx, mut rx) = mpsc::channel(16);
    gemini.stream_completion(req.clone(), tx).await.unwrap();
    let mut g_text = String::new();
    let mut g_tools = Vec::new();
    while let Some(ev) = rx.recv().await {
        match ev {
            ModelStreamEvent::TextDelta { text } => g_text.push_str(&text),
            ModelStreamEvent::ToolCall(tc) => g_tools.push(tc),
            _ => {}
        }
    }
    assert_eq!(g_text, "Checking ");
    assert_eq!(g_tools.len(), 1);
    assert_eq!(g_tools[0].name, "read_file");

    // 2. Test OpenAiCompatProvider (OpenRouter)
    let openrouter =
        OpenAiCompatProvider::new("openrouter", format!("{base}/v1"), Some("k".into()), "claude", 200_000)
            .unwrap();
    let (tx2, mut rx2) = mpsc::channel(16);
    openrouter.stream_completion(req, tx2).await.unwrap();
    let mut o_reason = String::new();
    let mut o_text = String::new();
    let mut o_tools = Vec::new();
    while let Some(ev) = rx2.recv().await {
        match ev {
            ModelStreamEvent::ReasoningDelta { text } => o_reason.push_str(&text),
            ModelStreamEvent::TextDelta { text } => o_text.push_str(&text),
            ModelStreamEvent::ToolCall(tc) => o_tools.push(tc),
            _ => {}
        }
    }
    assert_eq!(o_reason, "Thinking...");
    assert_eq!(o_text, "Hello ");
    assert_eq!(o_tools.len(), 1);
    assert_eq!(o_tools[0].name, "list_dir");
}

#[tokio::test]
async fn cli_subprocess_provider_pipes_stdin_stdout() {
    let script = "import sys, json; req=json.loads(sys.stdin.readline()); print(json.dumps({'type':'text_delta','text':'cli-ok:' + req['messages'][0]['content']})); print(json.dumps({'type':'finished'}))";
    let cli = CliSubprocessProvider::new(
        "py-agent",
        "python",
        vec!["-c".into(), script.into()],
        None,
    );
    let req = CompletionRequest {
        system_prompt: "sys".into(),
        messages: vec![ChatMessage::user("ping")],
        tools: Vec::new(),
        max_tokens: None,
        temperature: None,
    };
    let (tx, mut rx) = mpsc::channel(16);
    cli.stream_completion(req, tx).await.unwrap();
    let mut acc = String::new();
    while let Some(ev) = rx.recv().await {
        if let ModelStreamEvent::TextDelta { text } = ev {
            acc.push_str(&text);
        }
    }
    assert_eq!(acc, "cli-ok:ping");

    let mut reg = ProviderRegistry::with_defaults();
    assert_eq!(reg.active_brain_id, "gemini-free");
    reg.select_brain("openrouter-deepseek").unwrap();
    assert_eq!(reg.active_profile().unwrap().id, "openrouter-deepseek");
}

#[tokio::test]
async fn gguf_manager_downloads_verifies_sha256_and_deletes() {
    let payload: &'static [u8] = b"GGUF_MOCK_WEIGHTS_123456";
    let expected_sha = hex::encode(Sha256::digest(payload));

    let app = Router::new().route(
        "/model.gguf",
        get(move || async move { Body::from(payload) }),
    );
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });

    let dir = tempfile::tempdir().unwrap();
    let mgr = GgufModelManager::new(dir.path()).unwrap();
    let url = format!("http://{addr}/model.gguf");

    // Rejects wrong checksum and cleans up .part file
    assert!(
        mgr.download_and_verify(&url, "qwen.gguf", Some("0000"))
            .await
            .is_err()
    );
    assert!(mgr.list_installed().unwrap().is_empty());

    // Succeeds with valid checksum
    let (installed, sha) = mgr
        .download_and_verify(&url, "qwen.gguf", Some(&expected_sha))
        .await
        .unwrap();
    assert_eq!(sha, expected_sha);
    assert_eq!(installed.size_bytes, payload.len() as u64);
    assert_eq!(mgr.list_installed().unwrap().len(), 1);
    assert!(mgr.delete_model("qwen.gguf").unwrap());
    assert!(mgr.list_installed().unwrap().is_empty());
}

#[tokio::test]
async fn gemini_retries_after_429_rate_limit() {
    use std::sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    };

    let hits = Arc::new(AtomicUsize::new(0));
    let hits_route = hits.clone();
    let app = Router::new().route(
        "/v1beta/models/{model_action}",
        post(move || {
            let h = hits_route.clone();
            async move {
                let n = h.fetch_add(1, Ordering::SeqCst);
                if n == 0 {
                    Response::builder()
                        .status(429)
                        .header("retry-after", "0")
                        .body(Body::from("rate limited"))
                        .unwrap()
                } else {
                    Response::builder()
                        .header("content-type", "text/event-stream")
                        .body(Body::from(
                            "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"Recovered!\"}]}}]}\n\n",
                        ))
                        .unwrap()
                }
            }
        }),
    );

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });

    let gemini = GeminiProvider::with_base_url(
        format!("http://{addr}"),
        "fake-key",
        "gemini-2.5-flash",
    )
    .unwrap();
    let req = CompletionRequest {
        system_prompt: "sys".into(),
        messages: vec![ChatMessage::user("hi")],
        tools: Vec::new(),
        max_tokens: None,
        temperature: None,
    };
    let (tx, mut rx) = mpsc::channel(8);
    gemini.stream_completion(req, tx).await.unwrap();
    let mut text = String::new();
    while let Some(ev) = rx.recv().await {
        if let ModelStreamEvent::TextDelta { text: t } = ev {
            text.push_str(&t);
        }
    }
    assert_eq!(text, "Recovered!");
    assert_eq!(hits.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn local_llama_provider_parses_fallback_tools_over_sse() {
    use incode_providers::{LlamaServerManager, LocalLlamaProvider};

    let mgr = LlamaServerManager::new();
    assert!(!mgr.status().running);

    let app = Router::new().route(
        "/v1/chat/completions",
        post(|| async {
            let chunk = "Let me check.\n<tool_call>{\"name\":\"git_status\",\"arguments\":{}}</tool_call>";
            let sse = format!(
                "data: {{\"choices\":[{{\"delta\":{{\"content\":{}}}}}]}}\n\ndata: [DONE]\n\n",
                serde_json::to_string(chunk).unwrap()
            );
            Response::builder()
                .header("content-type", "text/event-stream")
                .body(Body::from(sse))
                .unwrap()
        }),
    );

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });

    let llama = LocalLlamaProvider::via_local_server(
        "qwen2.5-coder-1.5b.gguf",
        format!("http://{addr}/v1"),
        16_384,
    );
    let req = CompletionRequest {
        system_prompt: "sys".into(),
        messages: vec![ChatMessage::user("status")],
        tools: canonical_tools(false),
        max_tokens: None,
        temperature: None,
    };
    let (tx, mut rx) = mpsc::channel(16);
    llama.stream_completion(req, tx).await.unwrap();
    let mut calls = Vec::new();
    while let Some(ev) = rx.recv().await {
        if let ModelStreamEvent::ToolCall(tc) = ev {
            calls.push(tc);
        }
    }
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0].name, "git_status");
}
