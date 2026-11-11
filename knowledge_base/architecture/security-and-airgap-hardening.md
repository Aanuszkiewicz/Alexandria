---
id: security-and-airgap-hardening
title: "Security Model & Zero-Network Airgap Hardening Specification"
aliases: ["Security Model", "Airgap Hardening", "CSP & Threat Model"]
tags: [security, airgap, csp, network, hardening]
created: 2026-11-06
updated: 2026-11-06
status: stable
prerequisites:
  - "[[system-overview]]"
related_docs:
  - "[[llama-server-supervisor]]"
  - "[[sqlite-app-state-schema]]"
  - "[[tri-pane-notebooklm-ui]]"
affected_components:
  - "src-tauri/tauri.conf.json"
  - "src-tauri/src/sidecar.rs"
  - "src-tauri/src/generation/mod.rs"
  - "src-tauri/src/storage/state.rs"
summary: >-
  Architectural security specification detailing the zero-network airgap verification,
  loopback proxy isolation, strict Content Security Policy (CSP), and parameterized persistence guarantees.
---

# Security Model & Zero-Network Airgap Hardening

The **Local Wikipedia Research Studio** is built on a strict zero-network mandate: knowledge synthesis must run entirely on consumer hardware without remote dependencies, telemetry, or network exposure.

## 1. Network Airgap Guarantees

1. **Loopback Only:** All sidecar and client communication targets `127.0.0.1:{ephemeral_port}` exclusively.
2. **Explicit Host Binding:** The `llama-server` process is spawned with `--host 127.0.0.1` to prevent binding to `0.0.0.0` or exposing ports to local Wi-Fi/LAN networks.
3. **Proxy Leak Protection:** Both `LlamaClient` and `LlamaServerSupervisor` instantiate `reqwest::Client` with `.no_proxy()`, preventing system environment proxies (`HTTP_PROXY`, `ALL_PROXY`) from intercepting or forwarding local loopback requests.
4. **Zero Remote Assets:** `index.html` and bundled styles import zero remote fonts, analytics trackers, or CDN scripts.

## 2. Webview Content Security Policy (CSP)

In `src-tauri/tauri.conf.json`:

```json
"security": {
  "csp": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' asset: data: https://asset.localhost; connect-src 'self' ipc: http://ipc.localhost; font-src 'self'; object-src 'none'; base-uri 'self';"
}
```

- `connect-src 'self' ipc: http://ipc.localhost;`: Rejects any outbound HTTP/HTTPS/WebSocket request from the webview.
- `object-src 'none';`: Disables plugins, applets, and legacy active components.
- `base-uri 'self';`: Eliminates DOM base-tag injection.

## 3. Persistent Data & Query Safety

- **SQLite State Storage:** All queries in `src-tauri/src/storage/state.rs` utilize parameterized statements (`rusqlite::params![]`).
- **Lexical Indexing:** Tantivy query execution incorporates fallback sanitization for Lucene syntax characters, eliminating unhandled query parse exceptions.
- **IPC Safety:** Tauri IPC command signatures accept typed structures with serde validation. No command takes arbitrary filesystem paths or shell arguments.
