---
id: tri-pane-notebooklm-ui
title: "Tri-Pane NotebookLM-Style User Interface Specification"
aliases: ["Tri-Pane UI", "Notebook UI", "Frontend Specification"]
tags: [frontend, react, tailwind, ui, notebooklm]
created: 2026-11-06
updated: 2026-11-08
status: stable
prerequisites:
  - "[[system-overview]]"
related_docs:
  - "[[tiptap-editor-and-citation-chips]]"
  - "[[grounded-prompt-specification]]"
  - "[[hardware-profiling-and-memory-matrix]]"
affected_components:
  - "src/components/"
  - "src/components/profile/ProfileModal.tsx"
  - "src/App.tsx"
summary: >-
  Visual layout and functional specifications for the 3-panel NotebookLM-inspired
  desktop interface: Sources Drawer, Canvas Editor, Research Chat, and top-right Profile & Diagnostics modal.
---

# Tri-Pane NotebookLM-Style UI

The desktop UI provides a clean, distraction-free environment for exploratory synthesis. Built with **React 19**, **TipTap**, and **Tailwind CSS**, non-technical users never see terminal output, raw JSON, or model configuration flags.

## Top Application Header & Profile
- **Active Document Title:** Shows whether the current view is the primary notebook or a custom project note.
- **Zero-Network Local Airgap Badge:** Verified indicator with `ShieldCheck` icon.
- **Profile / Hardware Pill & Avatar (Top Right):**
  - Displays active model (e.g. `Profile: Qwen2.5-7B-Instruct (Metal)`).
  - Clicking either the pill or the user avatar opens the **System & Model Profile Dialog** (`ProfileModal.tsx`), giving instant access to:
    1. **Hardware Discovery:** Host chip, cores, unified memory, live available RAM, and visual memory partition budget breakdown.
    2. **Model Selection:** Operating Profile Matrix (Tier 1 Lean, Tier 2 Standard, Tier 3 Max Reasoning), local model GGUF weights library, and runtime generation controls (Context window, temperature, GPU layers).
    3. **Inference Runners:** Live auto-discovery and latency checks for `llama-server:8080`, `Ollama:11434`, and `LM Studio:1234`.

## Layout Wireframe

```
┌────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│  RESEARCH STUDIO  ─  [Notebook: Solid-State Battery Chemistry]         [⚡ Airgap]  [Profile: Qwen2.5] 👤│
├───────────────────────┬───────────────────────────────────────────────┬────────────────────────────────┤
│ SOURCES & SCOPE       │ NOTEBOOK CANVAS                               │ RESEARCH CHAT                  │
│                       │                                               │                                │
│ 📚 Corpus Grounding   │ # Comparative Electrolyte Breakdown           │ 💬 Assistant                   │
│  [x] Global Wiki (12M)│                                               │                                │
│                       │ Solid-state batteries replace liquid organic  │ What are the primary dendrite  │
│ 📌 Pinned Wikipedia   │ electrolytes with solid ion conductors [1].   │ mitigation techniques?         │
│  • [[Solid-state bat]]│                                               │ ────────────────────────────── │
│  • [[Fast ion cond]]  │ ## Critical Bottlenecks                       │ 🤖 Grounded Response:          │
│  • [[Lithium dendrite]│ Dendrite penetration across ceramic           │ Ceramic separator dendrites are│
│                       │ separators remains the principal failure      │ primarily mitigated using:     │
│ 📎 Project Notes      │ mechanism during high-rate charging [2].      │ 1. Interlayer lithium alloys   │
│  • Dendrites.md       │                                               │    (e.g., Li-In) [1].          │
│  • Ionic_calc.md      │ [ Extract Citation ]  [ Synthesize ]          │ 2. Hot isostatic pressing [2]. │
│                       │                                               │                                │
│ ＋ Add Custom PDF/Doc │ [ Preview ] [ TipTap ] [ Markdown ]           │ Sources Used:                  │
│   (Drag & Drop)       │                                               │ • [1] Fast ion conductor § 4   │
│                       │                                               │ • [2] Solid-state battery § 2  │
│                       │                                               │                                │
│                       │                                               │ [ Insert into Canvas ]         │
└───────────────────────┴───────────────────────────────────────────────┴────────────────────────────────┘
```

## Theme & Aesthetic
- **Color Palette:** Luxury dark-scholar obsidian aesthetic. Deep void background (`#090a0d`), smoked charcoal panels (`#111319`), elevated card surfaces (`#181a22`), hairline slate borders (`#242735`), warm amber/gold accents (`#d97706` / `#f59e0b` / `#fbbf24`), and golden citation badges.
- **Distraction-Free Editing:** No "Preview Mode" banner or warning boxes. Defaults directly to TipTap rich-text editing with live citation chips.
- **In-Canvas Source Reading:** Reading sources or full articles renders cleanly directly in the central canvas area (`SourceNoteCanvas`), avoiding disruptive popout dialogs.

## Panel Details

### Panel 1: Sources Drawer (Left)
- **Global Wikipedia Toggle:** Enables/disables universal search across all 9.45M chunks.
- **Pinned Wikipedia Articles:** Allows users to pin specific articles (`[[Article Name]]`) which inject an artificial retrieval boost ($+2.0$) into matching candidates.
- **Project Documents:** Lists local imported Markdown and PDF files parsed into the notebook's local SQLite database.
- **Draggable Notes:** Project notes can be dragged directly into the Research Chat panel to bind note content into the prompt context window.
- **Drag-and-Drop Ingestion Zone:** Native OS file drop to ingest custom references.

### Panel 2: Notebook Canvas (Center)
- Primary editing surface powered by TipTap (see [[tiptap-editor-and-citation-chips]]).
- Markdown formatting with full inline LaTeX math (`$E=mc^2$`), tables, and code blocks.
- Seamless Mode Swapping: Triggering "Insert into Canvas" or "Insert to Note" from research chat or evidence views immediately switches the canvas from read-only/source mode to TipTap mode, updates content, and commits the state synchronously to SQLite (`app_state.sqlite`).
- Action toolbar: **Extract Citation**, **Synthesize**, and **Verify Claim**.

### Panel 3: Research Chat & Inspector (Right)
- Conversational assistant with streaming token generation and collapsible sidebar mode.
- Multiple persistent chat threads per notebook with deletion/clearing controls.
- RAG toggle: Grounded research synthesis vs. direct parametric LLM conversation.
- Note Context Referencing: Users can click "Reference open note" or drag any note from the Sources Drawer into the chat. The attached note is displayed as an interactive chip with token approximation, and is injected into the model's system prompt (with an 8,000-character safety cutoff).
- Real-time display of retrieved source passages used for generation.
- **Insert into Canvas** button: Immediately closes any open source reader, activates TipTap mode, and appends the synthesized text with interactive citation chips directly into the active document.
