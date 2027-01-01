//! What a question does when the engine fails, with a stand-in `llama-server` that fails on
//! demand. In a process of its own, because it points the app at a data folder of its own.

use alexandria_lib::generation::{EventSink, StreamEvent};
use alexandria_lib::{answer, models, sidecar, ChatRequest};
use std::path::Path;
use std::sync::Mutex;

/// Counts its starts in `starts`. `broken` in its folder holds how many more engines, from now on,
/// answer like one whose GPU ran out of memory; `overflow`, how many questions are too long.
const FAKE_ENGINE: &str = r#"#!/usr/bin/env python3
import json, os, sys
from http.server import BaseHTTPRequestHandler, HTTPServer
here = os.path.dirname(os.path.abspath(__file__))
def take(name):
    path = os.path.join(here, name)
    n = int(open(path).read()) if os.path.exists(path) else 0
    if n: open(path, "w").write(str(n - 1))
    return n > 0
open(os.path.join(here, "starts"), "a").write("x")
broken = take("broken")
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def reply(self, code, body):
        self.send_response(code); self.end_headers(); self.wfile.write(body.encode())
    def do_GET(self): self.reply(200, "{}")
    def do_POST(self):
        self.rfile.read(int(self.headers["Content-Length"]))
        if broken: return self.reply(200, 'data: {"error":{"code":500,"message":"Compute error.","type":"server_error"}}\n\n')
        if take("overflow"): return self.reply(400, '{"error":{"type":"exceed_context_size_error"}}')
        lines = [{"choices":[{"delta":{"content":"Hello"}}]}, {"choices":[{"delta":{},"finish_reason":"stop"}]}, {"choices":[],"usage":{"prompt_tokens":7,"completion_tokens":1}}]
        self.reply(200, "".join("data: " + json.dumps(l) + "\n\n" for l in lines) + "data: [DONE]\n\n")
HTTPServer(("127.0.0.1", int(sys.argv[sys.argv.index("--port") + 1])), H).serve_forever()
"#;

#[derive(Default)]
struct Log(Mutex<Vec<StreamEvent>>);
impl EventSink for Log {
    fn emit(&self, ev: StreamEvent) {
        self.0.lock().unwrap().push(ev);
    }
}

async fn ask() -> (Result<(), String>, Vec<StreamEvent>) {
    let request = ChatRequest { id: "q".into(), query: "Hi".into(), history: vec![], passages: None, referenced_note: None, think: false, as_note: false };
    let log = Log::default();
    let result = answer(&request, &log).await;
    (result, log.0.into_inner().unwrap())
}

fn restarts(events: &[StreamEvent]) -> Vec<&str> {
    events.iter().filter_map(|e| if let StreamEvent::Restart(r) = e { Some(r.as_str()) } else { None }).collect()
}

#[tokio::test(flavor = "multi_thread")]
async fn questions_survive_a_broken_engine() {
    use std::os::unix::fs::PermissionsExt;
    let data = tempfile::tempdir().unwrap();
    std::env::set_var("ALEXANDRIA_DATA_DIR", data.path());
    let bin = data.path().join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::create_dir_all(data.path().join("models")).unwrap();
    let model = models::find("qwen3.5-9b").unwrap();
    std::fs::write(data.path().join("models").join(&model.filename), "").unwrap();
    let exe = bin.join("llama-server");
    std::fs::write(&exe, FAKE_ENGINE).unwrap();
    std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755)).unwrap();
    let starts = |dir: &Path| std::fs::read_to_string(dir.join("starts")).unwrap_or_default().len();
    let set = |name: &str, n: u32| std::fs::write(bin.join(name), n.to_string()).unwrap();

    // Broken once: replaced, and the question is answered without the user doing anything.
    set("broken", 1);
    let (result, events) = ask().await;
    result.unwrap();
    assert_eq!(restarts(&events), ["engine"]);
    assert!(events.contains(&StreamEvent::Token("Hello".into())) && events.contains(&StreamEvent::Usage { prompt: 7, answer: 1 }));
    assert_eq!(starts(&bin), 2);
    assert_eq!(sidecar::engine_status().state, "ready");

    // A healthy engine is kept for the next question.
    ask().await.0.unwrap();
    assert_eq!(starts(&bin), 2);

    // A prompt that's too long is shortened on the same engine.
    set("overflow", 2);
    let (result, events) = ask().await;
    result.unwrap();
    assert_eq!(restarts(&events), ["length", "length"]);
    assert_eq!(starts(&bin), 2);

    // Broken again and again: says why, instead of trying for ever.
    sidecar::discard_engine(sidecar::engine_status().port.unwrap(), None).await;
    set("broken", 2);
    let (result, events) = ask().await;
    assert!(result.unwrap_err().contains("ran out of memory"));
    assert_eq!(restarts(&events), ["engine"]);
    assert_eq!(sidecar::engine_status().state, "error");
    assert!(!sidecar::built_in_alive().await, "the broken engine must not stay");

    // Once there's memory again, the next question just works.
    ask().await.0.unwrap();
    assert_eq!(starts(&bin), 5);
    assert_eq!(sidecar::engine_status().state, "ready");
    sidecar::shutdown_now();
}
