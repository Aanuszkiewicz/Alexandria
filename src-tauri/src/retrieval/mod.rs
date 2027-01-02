pub mod encoders;
pub mod rrf;
pub mod rerank;

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use crate::GroundedChunkResult;
use crate::library::Library;
use crate::sources::{self, SearchPriority};
use crate::storage::lance::Passage;

/// Candidates taken from each of keyword and vector search.
const CANDIDATES: usize = 30;
/// Articles a question names that keyword search missed, and the passages taken from each.
const NAMED_ARTICLES: usize = 2;
const NAMED_PASSAGES: usize = 3;
/// Passages from the user's own sources the reranker reads, on top of the library's
/// `RERANK_CANDIDATES`: adding documents must never make library answers worse.
const OWN_CANDIDATES: usize = 8;
/// How many of the chosen articles' passages the reranker reads in a restricted search, where a
/// vague question ("summarize this") says little about which ones matter.
const RESTRICTED_CANDIDATES: usize = 32;
/// Own passages the reranker scores at least this relevant are kept (up to `OWN_KEPT`) even when
/// library passages fill the top places, so the library never hides what the user added.
const OWN_MIN_SCORE: f32 = 0.1;
const OWN_KEPT: usize = 2;
/// Places for own passages when the question is about the user's own material ("summarize my
/// report"). Such questions share few words with the text, so its scores mean little.
const OWN_KEPT_WHEN_ASKED: usize = 4;

pub struct Search<'a> {
    pub query: &'a str,
    pub top_k: usize,
    pub pinned_articles: &'a [String],
    /// Only the notebook's chosen sources: pinned articles and the user's own documents.
    pub restrict: bool,
    /// Also search this notebook's own sources.
    pub notebook_id: Option<&'a str>,
}

/// Search the library alone.
pub async fn execute_hybrid_search(
    query: &str,
    top_k: usize,
    pinned_articles: &[String],
    restrict_to_pinned: bool,
) -> Result<Vec<GroundedChunkResult>, String> {
    search(Search { query, top_k, pinned_articles, restrict: restrict_to_pinned, notebook_id: None }).await
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tokio::task::spawn_blocking(f).await.map_err(|e| format!("Search task failed: {}", e))
}

fn is_pinned(pinned: &[String], title: &str) -> bool {
    pinned.iter().any(|p| p.eq_ignore_ascii_case(title))
}

/// Hybrid BM25 + vector search over the active library and the notebook's own sources, fused with
/// RRF and reranked together. Every stage degrades rather than fails: without the encoders it's a
/// keyword search, without a library it searches own sources, and the other way round.
pub async fn search(req: Search<'_>) -> Result<Vec<GroundedChunkResult>, String> {
    let _priority = SearchPriority::take();
    let started = std::time::Instant::now();
    let pinned: Arc<[String]> = req.pinned_articles.into();
    let query: Arc<str> = req.query.into();

    let notebook = req.notebook_id.map(String::from);
    let (library, has_own) = blocking(move || {
        let has_own = notebook
            .map(|id| sources::list(crate::get_state_store(), &id).map(|l| !l.is_empty()).unwrap_or(false))
            .unwrap_or(false);
        (crate::library::active(), has_own)
    })
    .await?;
    // "Only my sources" with none chosen would answer from nothing, so it means everything.
    let restrict = req.restrict && (!pinned.is_empty() || has_own);
    let library = library.filter(|_| !restrict || !pinned.is_empty());

    // 1. Keyword search and query embedding, side by side.
    // In a restricted search both look inside the chosen articles only: their passages rarely make
    // the whole library's top 30.
    let only: Option<Vec<u32>> = match &library {
        Some(l) if restrict => Some(pinned.iter().filter_map(|t| l.titles.article_id(t).unwrap_or_default()).collect()),
        _ => None,
    };
    let lexical = async {
        match &library {
            Some(l) => keyword_search(l, &query, only.as_deref()).await,
            None => Vec::new(),
        }
    };
    let wants_vector = encoders::is_installed(&encoders::EMBEDDER)
        && (has_own || library.as_ref().map(|l| l.vectors_match).unwrap_or(false));
    let embedding = {
        let q = query.clone();
        blocking(move || wants_vector.then(|| encoders::embed_query(&q)))
    };
    let (lexical, embedding) = tokio::join!(lexical, embedding);
    let query_vector = match embedding {
        Ok(Some(Ok(v))) => Some(v),
        Ok(Some(Err(e))) | Err(e) => {
            log::warn!("[Retrieval] query embedding failed, keyword search only: {}", e);
            None
        }
        Ok(None) => None,
    };

    // 2. The library's candidates.
    let mut candidates = match &library {
        Some(lib) => library_candidates(lib, lexical, query_vector.as_deref(), &pinned, only).await?,
        None => Vec::new(),
    };

    // 3. The user's own sources get their share of the reranker's reading list.
    if let (Some(id), true) = (req.notebook_id, has_own) {
        let (id, q) = (id.to_string(), query.clone());
        let own = blocking(move || {
            sources::search(crate::get_state_store(), &id, &q, query_vector.as_deref(), OWN_CANDIDATES)
        })
        .await?
        .unwrap_or_else(|e| {
            log::warn!("[Retrieval] searching own sources failed: {}", e);
            Vec::new()
        });
        candidates = interleave(own, candidates);
    }

    // 4. Cross-encoder reranking down to top_k.
    let top_k = req.top_k.max(1);
    let out = blocking(move || {
        let limit = if restrict { RESTRICTED_CANDIDATES } else { rerank::RERANK_CANDIDATES } + candidates.iter().filter(|c| c.source_id.is_some()).count();
        let ranked = rerank::rerank(&query, candidates, usize::MAX, limit, |c| is_pinned(&pinned, &c.article_title));
        keep_own(ranked, top_k, asks_about_own(&query))
    })
    .await?;
    log::debug!("[Retrieval] {} passages in {:?}", out.len(), started.elapsed());
    Ok(out)
}

/// Alternate own and library passages, best first, so both reach the reranker (and without a
/// reranker, both reach the answer).
fn interleave(own: Vec<GroundedChunkResult>, library: Vec<GroundedChunkResult>) -> Vec<GroundedChunkResult> {
    let mut out = Vec::with_capacity(own.len() + library.len());
    let (mut a, mut b) = (own.into_iter(), library.into_iter());
    loop {
        match (a.next(), b.next()) {
            (None, None) => return out,
            (x, y) => out.extend(x.into_iter().chain(y)),
        }
    }
}

/// Does the question point at the user's own documents: "my report", "the file I added"?
fn asks_about_own(query: &str) -> bool {
    const THINGS: [&str; 14] = [
        "document", "documents", "doc", "docs", "file", "files", "report", "reports", "pdf", "pdfs", "paper", "papers", "source", "sources",
    ];
    let words: Vec<String> = query.to_lowercase().split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(String::from).collect();
    let is_thing = |w: &String| THINGS.contains(&w.as_str());
    let owned = words.iter().enumerate().any(|(i, w)| {
        // "my report", "my two uploaded files"
        (w == "my" || w == "our") && words[i + 1..].iter().take(3).any(is_thing)
    });
    let added = words.windows(2).any(|w| (w[0] == "i" || w[0] == "we") && ["added", "uploaded", "attached", "imported"].contains(&w[1].as_str()));
    // "the report", "this pdf": with documents in the notebook, that means one of them.
    let pointed = words.windows(2).any(|w| (w[0] == "the" || w[0] == "this") && ["document", "report", "pdf", "file"].contains(&w[1].as_str()));
    owned || pointed || (added && words.iter().any(is_thing))
}

/// The top `top_k`, with places guaranteed for relevant own passages, or for the best own
/// passages, first, when the question asks about them.
fn keep_own(ranked: Vec<GroundedChunkResult>, top_k: usize, asked: bool) -> Vec<GroundedChunkResult> {
    if asked {
        let (own, library): (Vec<_>, Vec<_>) = ranked.into_iter().partition(|c| c.source_id.is_some());
        let own: Vec<_> = own.into_iter().take(OWN_KEPT_WHEN_ASKED.min(top_k)).collect();
        let room = top_k - own.len();
        return own.into_iter().chain(library.into_iter().take(room)).collect();
    }
    let mut picked: Vec<usize> = (0..ranked.len().min(top_k)).collect();
    let is_own = |i: usize| ranked[i].source_id.is_some();
    let have = picked.iter().filter(|i| is_own(**i)).count();
    let extra: Vec<usize> = (picked.len()..ranked.len())
        .filter(|i| is_own(*i) && ranked[*i].rrf_score >= OWN_MIN_SCORE)
        .take(OWN_KEPT.saturating_sub(have))
        .collect();
    for i in extra {
        // Give up the lowest-ranked library passage, but never the best one.
        if let Some(pos) = picked.iter().rposition(|j| !is_own(*j)).filter(|pos| *pos > 0) {
            picked.remove(pos);
            picked.push(i);
        }
    }
    let keep: HashSet<usize> = picked.into_iter().collect();
    ranked.into_iter().enumerate().filter(|(i, _)| keep.contains(i)).map(|(_, c)| c).collect()
}

async fn keyword_search(lib: &Library, query: &str, only: Option<&[u32]>) -> Vec<Passage> {
    let mut hits = lib.passages.search_text(query, CANDIDATES, only).await.unwrap_or_else(|e| {
        log::warn!("[Retrieval] keyword search failed: {}", e);
        Vec::new()
    });
    // The index leaves out words like "the", "who" and "a", which are all some titles have. So an
    // article the question names, and keyword search missed, is put first.
    let mut named = lib.titles.named_in(query).unwrap_or_default();
    if hits.is_empty() && named.is_empty() {
        named.extend(lib.titles.article_id(query.trim_matches(|c: char| !c.is_alphanumeric())).unwrap_or_default());
    }
    named.retain(|id| only.map_or(true, |o| o.contains(id)) && !hits.iter().any(|h| h.article_id == *id));
    for id in named.into_iter().take(NAMED_ARTICLES).rev() {
        let start = lib.passages.article(id).await.unwrap_or_default();
        hits.splice(0..0, start.into_iter().take(NAMED_PASSAGES));
    }
    hits.truncate(CANDIDATES);
    hits
}

fn from_hit(hit: Passage, score: f32) -> GroundedChunkResult {
    GroundedChunkResult {
        chunk_id: hit.chunk_id,
        article_id: hit.article_id,
        article_title: hit.article_title,
        section_path: hit.section_path,
        stratum: hit.stratum,
        text: hit.text,
        rrf_score: score,
        source_id: None,
    }
}

async fn library_candidates(
    lib: &Arc<Library>,
    lexical: Vec<Passage>,
    query_vector: Option<&[f32]>,
    pinned: &Arc<[String]>,
    // Search only these articles.
    only: Option<Vec<u32>>,
) -> Result<Vec<GroundedChunkResult>, String> {
    // Vectors only mean something when the library was built with our embedder.
    let dense = match query_vector.filter(|_| lib.vectors_match) {
        Some(v) => match &only {
            Some(ids) => lib.passages.search_knn_in(v, CANDIDATES, ids).await,
            None => lib.passages.search_knn(v, CANDIDATES).await,
        }
        .unwrap_or_else(|e| {
            log::warn!("[Retrieval] vector search failed, keyword search only: {}", e);
            Vec::new()
        }),
        None => Vec::new(),
    };
    let lexical_ranks: Vec<(u64, usize)> = lexical.iter().enumerate().map(|(i, h)| (h.chunk_id, i + 1)).collect();
    let dense_ranks: Vec<(u64, usize)> = dense.iter().enumerate().map(|(i, (id, _))| (*id, i + 1)).collect();
    let mut fused = rrf::calculate_rrf(&dense_ranks, &lexical_ranks);

    let mut hits: HashMap<u64, Passage> = lexical.into_iter().map(|h| (h.chunk_id, h)).collect();
    // Passages only vector search found.
    let unread: Vec<u64> = fused.iter().map(|c| c.chunk_id).filter(|id| !hits.contains_key(id)).collect();
    match lib.passages.passages_by_id(&unread).await {
        Ok(read) => hits.extend(read.into_iter().map(|h| (h.chunk_id, h))),
        Err(e) => log::warn!("[Retrieval] some passages can't be read, going on without them: {}", e),
    }
    if !pinned.is_empty() {
        for c in &mut fused {
            if hits.get(&c.chunk_id).map(|h| is_pinned(pinned, &h.article_title)).unwrap_or(false) {
                c.rrf_score += 0.05; // Pinned boost per [[dual-path-hybrid-search]]
            }
        }
        fused.sort_by(|a, b| b.rrf_score.total_cmp(&a.rrf_score));
    }
    let restrict = only.is_some();
    let mut out: Vec<GroundedChunkResult> = fused
        .into_iter()
        .filter_map(|c| hits.remove(&c.chunk_id).map(|h| from_hit(h, c.rrf_score)))
        .filter(|c| !restrict || is_pinned(pinned, &c.article_title))
        .take(40)
        .collect();
    // Without vectors, a question that shares no words with the articles finds little: fill up
    // from their beginnings.
    if restrict && out.len() < RESTRICTED_CANDIDATES {
        let mut seen: HashSet<u64> = out.iter().map(|c| c.chunk_id).collect();
        for title in pinned.iter() {
            for hit in lib.article(title).await.unwrap_or_default().into_iter().take(60) {
                if seen.insert(hit.chunk_id) {
                    out.push(from_hit(hit, 0.0));
                }
            }
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn passage(id: u64, own: bool, score: f32) -> GroundedChunkResult {
        GroundedChunkResult {
            chunk_id: id,
            article_id: 0,
            article_title: "T".into(),
            section_path: String::new(),
            stratum: 0,
            text: String::new(),
            rrf_score: score,
            source_id: own.then(|| "src".into()),
        }
    }
    fn ids(v: &[GroundedChunkResult]) -> Vec<u64> {
        v.iter().map(|c| c.chunk_id).collect()
    }

    #[test]
    fn relevant_own_sources_always_get_a_place_beside_the_library() {
        let mut ranked: Vec<_> = (0..6).map(|i| passage(i, false, 0.9)).collect();
        ranked.push(passage(10, true, 0.5));
        ranked.push(passage(11, true, 0.01)); // irrelevant: not forced in
        assert_eq!(ids(&keep_own(ranked, 6, false)), [0, 1, 2, 3, 4, 10]);
        // Already represented, or too few candidates to choose from: order untouched.
        assert_eq!(ids(&keep_own(vec![passage(1, true, 0.9), passage(2, false, 0.8)], 6, false)), [1, 2]);
    }

    #[test]
    fn questions_about_own_documents_put_them_first() {
        for q in ["What was the main conclusion of my report?", "Summarize the document I added", "what do my two uploaded files say", "What does the report suggest?"] {
            assert!(asks_about_own(q), "{}", q);
        }
        for q in ["What is the Pentagon Papers case?", "How do my kidneys filter blood?", "Sources of the Nile", "What did the Warren report conclude?", "Which file format did I hear about?"] {
            assert!(!asks_about_own(q), "{}", q);
        }
        let mut ranked: Vec<_> = (0..6).map(|i| passage(i, false, 0.9)).collect();
        ranked.extend((10..16).map(|i| passage(i, true, 0.01)));
        assert_eq!(ids(&keep_own(ranked, 6, true)), [10, 11, 12, 13, 0, 1]);
    }

    #[test]
    fn own_and_library_candidates_alternate() {
        let out = interleave(vec![passage(1, true, 0.0)], vec![passage(2, false, 0.0), passage(3, false, 0.0)]);
        assert_eq!(ids(&out), [1, 2, 3]);
    }

    #[tokio::test]
    async fn titles_made_of_common_words_are_found() {
        let (_d, lib) = crate::library::tests::open_library(&["The Who", "Vitamin A", "Vitamin C", "It"]);
        for (q, title) in [("Who are The Who?", "The Who"), ("vitamin A deficiency", "Vitamin A"), ("It", "It"), ("vitamin C", "Vitamin C")] {
            let hits = keyword_search(&lib, q, None).await;
            assert!(hits.iter().any(|h| h.article_title == title), "{}", q);
        }
        assert!(keyword_search(&lib, "Who are The Who?", Some(&[1])).await.is_empty());
    }

    #[tokio::test]
    async fn test_hybrid_search_execution() {
        let results = execute_hybrid_search("battery", 3, &[], false).await;
        assert!(results.is_ok());
        let hits = results.unwrap();
        assert!(!hits.is_empty());
        assert!(hits.iter().any(|h| h.article_title.to_lowercase().contains("battery") || h.text.to_lowercase().contains("battery")));
    }

    /// A restricted search reads the whole article, not just what ranks in the whole library.
    /// Needs the Vital Articles library and the encoders.
    #[tokio::test]
    #[ignore]
    async fn restricted_search_finds_passages_deep_in_the_pinned_article() {
        let pinned = ["Rome".to_string()];
        for (q, word) in [("Which river runs through the city?", "tiber"), ("What is public transport like?", "metro")] {
            let t = std::time::Instant::now();
            let hits = execute_hybrid_search(q, 6, &pinned, true).await.unwrap();
            println!("{:?} {} -> {:?}", t.elapsed(), q, hits.iter().map(|h| &h.section_path).collect::<Vec<_>>());
            assert!(hits.len() == 6 && hits.iter().all(|h| h.article_title == "Rome"));
            assert!(hits.iter().any(|h| h.text.to_lowercase().contains(word)), "{}", q);
        }
    }

    /// Needs the encoders installed and the Vital Articles library built into `data/`
    /// (docs/development.md → "First library").
    #[tokio::test]
    #[ignore]
    async fn semantic_search_ranks_paraphrased_questions() {
        assert!(crate::library::active().unwrap().vectors_match, "library not built with the embedder");
        // Each question avoids the article's title words.
        // (question, topic). Relevance is per passage: the best answer can sit in a neighbouring
        // article ("Natural disaster > Tsunami", or "Light" saying "Sunlight provides the energy
        // that green plants use to create sugars"), so the top passage's title or section must
        // name the topic, and its text must mention it.
        let cases = [
            ("how do green plants turn sunlight into sugar", "photosynth"),
            ("the mould-derived drug that first cured bacterial infections", "penicillin"),
            ("giant sea waves caused by undersea earthquakes", "tsunami"),
            ("region of spacetime where gravity is so strong nothing escapes", "black hole"),
            ("Gutenberg's movable type invention that spread books across Europe", "print"),
            ("what caused the fall of the Western Roman Empire", "roman"),
        ];
        for (q, topic) in cases {
            let t = std::time::Instant::now();
            let hits = execute_hybrid_search(q, 3, &[], false).await.unwrap();
            let top = &hits[0];
            println!("{:?}  {:<70} -> {} :: {}", t.elapsed(), q, top.article_title, top.section_path);
            let located = format!("{} {}", top.article_title, top.section_path).to_lowercase();
            let text = top.text.to_lowercase();
            assert!(located.contains(topic) || text.contains(topic), "query: {} -> {:?}", q, top.article_title);
        }
    }
}
