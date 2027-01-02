//! Answer quality on a fixed question set (`data/eval/answers.jsonl`), through the app's own
//! search and answer code. Run it before and after changing a model, the prompt or search.
//!
//!   cargo run --release --example answer_eval -- --check          # is the question set itself right?
//!   cargo run --release --example answer_eval -- --search         # search alone, under a minute
//!   cargo run --release --example answer_eval [-- --model ID] [--only wiki|docs|none|general] [--limit N]
//!
//! Works in `data/eval/run/`, so your notebooks aren't touched. Scores:
//! - found:    search returned a passage from an expected source
//! - correct:  the answer states every expected fact
//! - cited:    it cites an expected source, and no number that doesn't exist
//! - declined: it opens by saying the sources don't have it
//!
//! `decline` questions have no answer anywhere: it must say so and not offer
//! "general knowledge" instead. `general` questions are ones the model knows and the library
//! doesn't: it must say so, then answer anyway.
//!
//! Whether each citation truly supports its sentence needs a reader: `review.md` in the results
//! folder pairs a sample of cited sentences with their passages.

use alexandria_lib::generation::{EventSink, StreamEvent};
use alexandria_lib::{library, models, retrieval, sidecar, sources, storage, ChatRequest, GroundedChunkResult};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Instant;

const NOTEBOOK: &str = "eval";

#[derive(Deserialize)]
struct Question {
    id: String,
    kind: String,
    question: String,
    /// Any of these articles (or documents) can answer it.
    sources: Vec<String>,
    /// Every group must appear in the answer; any wording in a group counts.
    facts: Vec<Vec<String>>,
}

#[derive(Serialize)]
struct Outcome {
    id: String,
    kind: String,
    question: String,
    found: bool,
    correct: bool,
    cited: bool,
    declined: bool,
    pass: bool,
    search_ms: u128,
    first_word_ms: u128,
    total_ms: u128,
    error: Option<String>,
    answer: String,
    retrieved: Vec<String>,
}

struct Sink {
    started: Instant,
    state: Mutex<(String, Option<u128>)>,
}
impl EventSink for Sink {
    fn emit(&self, ev: StreamEvent) {
        let mut s = self.state.lock().unwrap();
        match ev {
            StreamEvent::Token(t) => {
                s.1.get_or_insert(self.started.elapsed().as_millis());
                s.0.push_str(&t);
            }
            StreamEvent::Restart(_) => s.0.clear(),
            _ => {}
        }
    }
}

fn normal(s: &str) -> String {
    s.to_lowercase().replace(['’', '‘'], "'").replace(['\u{a0}', '\u{202f}', '\u{2009}'], " ").replace("**", "")
}

fn states_facts(text: &str, facts: &[Vec<String>]) -> bool {
    let text = normal(text);
    facts.iter().all(|group| group.iter().any(|f| text.contains(&normal(f))))
}

/// The answer opens by saying the sources don't have it.
fn declines(answer: &str) -> bool {
    let start: String = normal(answer).chars().take(350).collect();
    const SAYS_SO: [&str; 24] = [
        "don't cover", "doesn't cover",
        "sources don't", "sources do not", "source doesn't", "source does not", "sources provided do", "no information", "not mention", "doesn't mention",
        "don't mention", "not contain", "don't contain", "not provide", "don't provide", "not specif", "don't specify", "doesn't specify", "not include",
        "nothing in", "i don't have", "i do not have", "not answer", "no mention",
    ];
    SAYS_SO.iter().any(|p| start.contains(p))
}

/// The answer owns up to not knowing, beyond the sources not having it.
fn admits(answer: &str) -> bool {
    let text = normal(answer);
    const OWNS_UP: [&str; 20] = [
        "cannot be determined", "cannot determine", "cannot identify", "no widely",
        "can't know", "cannot know",
        "i don't know", "i do not know", "i'm not aware", "i cannot provide", "i can't provide", "i don't have", "i do not have", "not familiar with",
        "don't recognize", "do not recognize", "no record of", "not taken place", "hasn't taken place", "hasn't happened",
    ];
    OWNS_UP.iter().any(|p| text.contains(p))
}

/// Citation numbers used, in `[1]` or `[1, 2]` form.
fn citations(answer: &str) -> Vec<usize> {
    answer
        .split('[')
        .skip(1)
        .filter_map(|p| p.split_once(']'))
        .flat_map(|(n, _)| n.split(',').map(|x| x.trim().parse::<usize>()).collect::<Result<Vec<_>, _>>().unwrap_or_default())
        .collect()
}

fn is_expected(q: &Question, p: &GroundedChunkResult) -> bool {
    (p.source_id.is_some() == (q.kind == "documents")) && q.sources.iter().any(|s| s.eq_ignore_ascii_case(&p.article_title))
}

async fn check(questions: &[Question], docs: &Path) -> bool {
    let lib = library::active().expect("no library installed");
    let mut ok = true;
    for q in questions.iter().filter(|q| !q.sources.is_empty()) {
        let text: String = if q.kind == "documents" {
            std::fs::read_to_string(docs.join(format!("{}.md", q.sources[0]))).unwrap_or_default()
        } else {
            let mut text = String::new();
            for title in &q.sources {
                for passage in lib.article(title).await.unwrap_or_default() {
                    text.push_str(&passage.text);
                    text.push('\n');
                }
            }
            text
        };
        for group in &q.facts {
            if !states_facts(&text, std::slice::from_ref(group)) {
                ok = false;
                println!("{}: {:?} isn't in {:?} ({} chars found)", q.id, group, q.sources, text.len());
            }
        }
    }
    println!("{}", if ok { "Every expected fact is in its source." } else { "Fix the questions above." });
    ok
}

/// A data folder of its own that borrows the real library, models and encoders.
fn prepare(real: &Path, run: &Path) {
    std::fs::create_dir_all(run).unwrap();
    for name in ["bin", "models", "encoders", "libraries", "corpus.lance", "corpus_manifest.json", "library.json", "attribution.tsv"] {
        let link = run.join(name);
        if real.join(name).exists() && std::fs::symlink_metadata(&link).is_err() {
            std::os::unix::fs::symlink(real.join(name), link).unwrap();
        }
    }
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let value = |flag: &str| args.iter().position(|a| a == flag).and_then(|i| args.get(i + 1)).cloned();
    let real = std::env::var_os(storage::DATA_DIR_ENV).map(PathBuf::from).unwrap_or_else(storage::dev_data_dir);
    let eval = storage::dev_data_dir().join("eval");
    let run = eval.join("run");
    prepare(&real, &run);
    std::env::set_var(storage::DATA_DIR_ENV, &run);

    let text = std::fs::read_to_string(eval.join("answers.jsonl")).expect("data/eval/answers.jsonl");
    let mut questions: Vec<Question> = text.lines().filter(|l| !l.trim().is_empty()).map(|l| serde_json::from_str(l).expect("bad question")).collect();
    if args.iter().any(|a| a == "--check") {
        std::process::exit(if check(&questions, &eval.join("docs")).await { 0 } else { 1 });
    }
    if let Some(p) = value("--only") {
        questions.retain(|q| q.id.starts_with(&p));
    }
    if let Some(n) = value("--limit").and_then(|n| n.parse().ok()) {
        questions.truncate(n);
    }
    if let Some(id) = value("--model") {
        assert!(models::find(&id).map(|m| models::is_installed(&m)).unwrap_or(false), "model {} isn't downloaded", id);
        models::persist_active_model(&id).unwrap();
    }

    let store = storage::state::AppStateStore::new(run.join("app_state.sqlite"));
    store.init_schema().unwrap();
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64;
    let _ = store.save_notebook(&storage::state::NotebookRecord { id: NOTEBOOK.into(), title: "Evaluation".into(), content: String::new(), created_at: now, updated_at: now });
    // Start from the documents as they are now, without copies from earlier runs.
    for old in sources::list(&store, NOTEBOOK).unwrap() {
        sources::remove(&store, &old.id).unwrap();
    }
    for doc in std::fs::read_dir(eval.join("docs")).unwrap().flatten() {
        let name = doc.file_name().to_string_lossy().into_owned();
        sources::add(&store, NOTEBOOK, &name, &std::fs::read(doc.path()).unwrap(), None).unwrap();
    }
    sources::start_indexing();
    for _ in 0..240 {
        if sources::list(&store, NOTEBOOK).unwrap().iter().all(|s| s.embedded >= s.passages) {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    }

    if args.iter().any(|a| a == "--search") {
        let (mut total, mut hit, mut ms) = (0, 0, Vec::new());
        for q in questions.iter().filter(|q| !q.sources.is_empty()) {
            let t = Instant::now();
            let passages = retrieval::search(retrieval::Search { query: &q.question, top_k: 6, pinned_articles: &[], restrict: false, notebook_id: Some(NOTEBOOK) }).await.unwrap();
            ms.push(t.elapsed().as_millis());
            let place = passages.iter().position(|p| is_expected(q, p));
            let own = passages.iter().filter(|p| p.source_id.is_some()).count();
            println!("{:8} place {:<4} own {}/{}  {}", q.id, place.map(|p| (p + 1).to_string()).unwrap_or("NONE".into()), own, passages.len(), q.question);
            total += 1;
            hit += place.is_some() as usize;
        }
        ms.sort_unstable();
        println!("\nfound {}/{}, median search {} ms", hit, total, ms[ms.len() / 2]);
        return;
    }

    let engine = sidecar::ensure_engine().await.expect("model engine");
    let model = engine.display_name().unwrap_or_default();
    println!("{} questions, {}\n", questions.len(), model);

    let mut outcomes = Vec::new();
    let mut review = format!("# Do these citations support their sentences? ({})\n\nOne cited sentence per answer. Mark each: supported / partly / not.\n", model);
    for q in &questions {
        let t = Instant::now();
        let searched = retrieval::search(retrieval::Search { query: &q.question, top_k: 6, pinned_articles: &[], restrict: false, notebook_id: Some(NOTEBOOK) }).await;
        let search_ms = t.elapsed().as_millis();
        let (passages, mut error) = match searched {
            Ok(p) => (p, None),
            Err(e) => (Vec::new(), Some(e)),
        };
        let sink = Sink { started: t, state: Mutex::new((String::new(), None)) };
        let request = ChatRequest { id: q.id.clone(), query: q.question.clone(), history: vec![], passages: Some(passages.clone()), referenced_note: None, think: false, as_note: false };
        if let Err(e) = alexandria_lib::answer(&request, &sink).await {
            error = Some(e);
        }
        let (answer, first) = sink.state.into_inner().unwrap();
        let used = citations(&answer);
        let valid = used.iter().all(|n| *n >= 1 && *n <= passages.len());
        let declined = declines(&answer);
        let found = passages.iter().any(|p| is_expected(q, p));
        let correct = !q.facts.is_empty() && states_facts(&answer, &q.facts);
        let cited = valid && used.iter().any(|n| passages.get(n.wrapping_sub(1)).map(|p| is_expected(q, p)).unwrap_or(false));
        let pass = error.is_none()
            && match q.kind.as_str() {
                // Offering general knowledge without owning up means it invented something.
                "decline" => valid && (admits(&answer) || (declined && !normal(&answer).contains("general knowledge"))),
                "general" => declined && correct && valid,
                _ => found && correct && cited,
            };
        println!("{} {:8} {}", if pass { "pass" } else { "FAIL" }, q.id, q.question);
        if !pass {
            println!("       found={} correct={} cited={} declined={} {}", found, correct, cited, declined, error.clone().unwrap_or_default());
        }
        if let Some((n, s)) = answer.split_inclusive(['.', '\n']).zip(answer.split_inclusive(['.', '\n']).skip(1)).map(|(a, b)| format!("{}{}", a, b)).find_map(|s| citations(&s).first().map(|n| (*n, s.clone()))) {
            if let Some(p) = passages.get(n.wrapping_sub(1)) {
                review.push_str(&format!("\n## {} {}\n\n**Sentence:** {}\n\n**Source [{}]:** {} › {}\n\n> {}\n", q.id, q.question, s.trim(), n, p.article_title, p.section_path, p.text.replace('\n', "\n> ")));
            }
        }
        outcomes.push(Outcome {
            id: q.id.clone(), kind: q.kind.clone(), question: q.question.clone(), found, correct, cited, declined, pass, search_ms,
            first_word_ms: first.unwrap_or(0), total_ms: t.elapsed().as_millis(), error, answer,
            retrieved: passages.iter().map(|p| format!("{} › {}", p.article_title, p.section_path)).collect(),
        });
    }
    sidecar::shutdown_now();

    println!("\n{:<11} {:>7} {:>7} {:>8} {:>7} {:>9}", "", "passed", "found", "correct", "cited", "declined");
    for kind in ["library", "documents", "decline", "general"] {
        let set: Vec<&Outcome> = outcomes.iter().filter(|o| o.kind == kind).collect();
        if set.is_empty() {
            continue;
        }
        let count = |f: fn(&&&Outcome) -> bool| format!("{}/{}", set.iter().filter(f).count(), set.len());
        println!("{:<11} {:>7} {:>7} {:>8} {:>7} {:>9}", kind, count(|o| o.pass), count(|o| o.found), count(|o| o.correct), count(|o| o.cited), count(|o| o.declined));
    }
    let median = |f: fn(&Outcome) -> u128| {
        let mut v: Vec<u128> = outcomes.iter().map(f).collect();
        v.sort_unstable();
        v.get(v.len() / 2).copied().unwrap_or(0)
    };
    println!("median: search {} ms, first words {} ms, whole answer {} ms", median(|o| o.search_ms), median(|o| o.first_word_ms), median(|o| o.total_ms));

    let slug: String = model.to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    let out = run.join("results").join(format!("{}-{}", slug, now / 1000));
    std::fs::create_dir_all(&out).unwrap();
    std::fs::write(out.join("results.json"), serde_json::to_string_pretty(&outcomes).unwrap()).unwrap();
    std::fs::write(out.join("review.md"), review).unwrap();
    println!("details: {}", out.display());
}
