# Bidirectional-02: Browser-Based Agents for Web Search — A First-Principles Analysis

**Date:** 2026-06-07  
**Scope:** Should long-running web-search agents run in the browser or on the server?  
**Research Phase:** Bidirectional (cross-domain impact analysis)  

---

## 1. First-Principles Deconstruction

### 1.1 What Is the Fundamental Problem?

The user wants an agent that searches the web, reasons over results, and persists its work over long durations. Strip away all implementation details and we have:

> **Axiom 1:** Information exists on servers (the web).
> **Axiom 2:** Reasoning requires a model (LLM).
> **Axiom 3:** The user interacts via a client (browser).
> **Axiom 4:** Persistence requires storage.

The question is not "browser vs. server." The question is: **where do reasoning, storage, and orchestration live relative to the information and the user?**

### 1.2 The Latency Equation

For any agent action, total latency is:

```
L_total = L_model + L_network + L_storage + L_serial
```

| Component | Browser-Agent | Server-Agent | Hybrid |
|-----------|--------------|--------------|--------|
| **L_model** | ~50–200ms/token (WebGPU, local) [^31] | ~20–100ms/token (datacenter GPU) | Context-dependent |
| **L_network** | Zero to model; high to search APIs | High to user; low to search APIs | Split |
| **L_storage** | IndexedDB (~1–10ms) | SSD/Redis (~0.1–1ms) | Sync cost |
| **L_serial** | Single-threaded JS event loop | Multi-core, parallel | Coordination cost |

**Insight:** The browser wins on model-to-user latency. The server wins on model throughput and search API locality. There is no universal optimum — the optimum depends on which term dominates the user's task.

### 1.3 The Uncertainty Principle (Feynman's Razor)

> "Any measurement made without knowledge of uncertainty is meaningless."

Applied to agent architecture:

| Decision | Known Uncertainty | Unknown Uncertainty |
|----------|-------------------|---------------------|
| Browser inference | Model size cap (~7B params), GPU memory limit | Thermal throttling, browser tab suspension |
| Server inference | Network jitter, cost per token | Provider rate limits, queue depth |
| Search API latency | Documented P99 | Result freshness, A/B test variants |
| State persistence | IndexedDB quota (varies by browser) | Data eviction policy, corruption rate |

**Implication:** Any architecture claim without quantified error bounds is unfalsifiable. We must test with confidence intervals, not binary assertions.

---

## 2. Browser Constraints — Derived from First Principles

### 2.1 The Browser Is a Sandbox, Not an OS

From WebLLM research [^31][^32]:

```
Browser Runtime ≠ Operating System
├── No native process model (only JS event loop + Workers)
├── No direct file system (File System Access API is permission-gated)
├── No persistent background execution (Service Workers are event-driven, not continuous)
├── Memory limit: ~2–4GB per tab (browser-dependent, opaque)
├── Compute: WebGPU ≈ 80% of native Metal/CUDA [^31]
└── Network: CORS, CSP, and third-party cookie restrictions
```

**Critical insight:** The browser cannot run a *continuous* agent loop. It can only run *event-driven* agents that wake up on user action, message, or scheduled alarm (and even alarms are throttled).

### 2.2 The Tab Lifecycle Problem

Browser tabs are ephemeral by design:
- **Frozen:** Background tabs pause JS execution after ~5 minutes.
- **Discarded:** Under memory pressure, the browser kills tabs without warning.
- **Reloaded:** User refreshes, losing all in-memory state.

**Implication:** A browser agent must treat its runtime as *cattle, not pets* — exactly the Anthropic insight [^3], but imposed by the browser vendor, not the architect.

### 2.3 WebGPU — A Partial Solution with Limits

WebGPU enables local LLM inference at ~80% native performance [^31]. But:

| Limit | Impact |
|-------|--------|
| No direct GPU memory management | Cannot load models > available VRAM |
| Shader compilation on first use | 2–3 second cold-start latency [^33] |
| Browser-specific implementations | Chrome ≠ Firefox ≠ Safari |
| No multi-GPU support | Single device only |
| Spectre mitigations restrict SharedArrayBuffer | Zero-copy IPC disabled in most deployments |

**Implication:** WebGPU is viable for *small* models (1–7B params) on *modern* hardware. It is not a general solution for frontier models.

---

## 3. What the Greats Actually Built (and Why)

### 3.1 WebLLM / MLC AI (CMU + NVIDIA)

**What they built:** A complete LLM inference engine running in the browser via WebGPU + WASM + Web Workers [^31][^32].

**Why they built it:**
> "The web browser is an appealing platform for on-device deployment: universally accessible, provides a natural agentic environment, and abstracts out different device backends." [^31]

**Key architectural decisions:**
- **ServiceWorkerMLCEngine** (frontend) + **MLCEngine** (Web Worker) — separates UI from compute
- **IndexedDB cache** for model weights — survives across sessions
- **OpenAI-compatible API** — drop-in replacement for cloud endpoints

**What they did NOT build:** A long-running background agent. WebLLM requires an active tab or extension context. It is inference infrastructure, not agent orchestration.

### 3.2 Gemma Gem / On-Device Browser Agents

**What they built:** Chrome extensions that run Gemma 4 entirely on-device for web automation [^34][^35].

**Architecture:**
```
Offscreen Document (model + agent loop)  ←→  Service Worker (router)  ←→  Content Script (DOM tools)
     WebGPU inference                           Screenshot/JS exec             Click, type, extract
```

**Why this architecture:**
- Chrome MV3 requires extensions to use Service Workers (not background pages)
- Offscreen Documents are the only way to run persistent JS in MV3
- Content Scripts are the only way to access the DOM

**Limitation:** The agent dies when the extension popup closes, unless an offscreen document is kept alive — which Chrome discourages.

### 3.3 Mozilla.ai — WASM Agents Blueprint

**What they built:** Python agents running via Pyodide (WASM) in the browser, with local inference [^36].

**Insight:**
> "Browser-based AI today suffers from a fundamental mismatch: we build sophisticated frontends that are ultimately just fancy HTTP clients to distant GPU clusters." [^36]

**Their 3W stack:**
- **WebLLM** — eliminates remote API dependency
- **WASM** — near-native performance for agent logic
- **WebWorkers** — prevents UI blocking

**Critical gap:** Pyodide has package restrictions. Not all Python agent frameworks compile to WASM.

### 3.4 MCP in the Browser

**What exists:** Browser-compatible MCP client SDKs [^37], web-based MCP marketplaces [^38].

**Architecture pattern:**
```
Browser (MCP Client)  ←→  SSE/WebSocket  ←→  MCP Server  ←→  Tools/APIs
```

**Why this pattern dominates:** MCP servers need to run in unrestricted environments (file system, network, databases). The browser cannot host arbitrary MCP servers due to sandboxing. So the browser becomes a *thin client* for MCP orchestration.

---

## 4. Cross-Impact Analysis: Browser vs. Server for Web Search

### 4.1 The Web Search Task Decomposition

```
Web Search Agent = Query Generation + Result Retrieval + Content Extraction + Synthesis + Citation
```

| Sub-task | Browser Advantage | Server Advantage |
|----------|-------------------|------------------|
| **Query generation** | Low latency, local model | Better model quality (larger params) |
| **Result retrieval** | Direct fetch (no proxy) | Can use premium APIs (SerpAPI, etc.) |
| **Content extraction** | Has DOM access if on same page | Can run headless browser fleet |
| **Synthesis** | Private (no data leaves device) | Faster with datacenter GPU |
| **Citation** | Same-origin verification | Persistent link validation |

### 4.2 The Hybrid Architecture (Derived)

From the constraints, the optimal architecture is not pure browser or pure server — it is **tiered**:

```
┌─────────────────────────────────────────────────────────────┐
│  BROWSER LAYER (latency-sensitive, privacy-critical)        │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────────────┐ │
│  │ UI + Input  │  │ Local Cache │  │ Lightweight Model   │ │
│  │ (React/Vue) │  │ (IndexedDB) │  │ (3B–7B, WebGPU)     │ │
│  └──────┬──────┘  └──────┬──────┘  └──────────┬──────────┘ │
│         │                │                    │            │
│  ┌──────▼────────────────▼────────────────────▼──────────┐ │
│  │         Service Worker (event-driven orchestrator)     │ │
│  │         - Syncs with server when online                │ │
│  │         - Queues tasks when offline                    │ │
│  │         - Manages local model lifecycle                │ │
│  └───────────────────────┬────────────────────────────────┘ │
└──────────────────────────┼──────────────────────────────────┘
                           │ WebSocket / SSE
┌──────────────────────────▼──────────────────────────────────┐
│  SERVER LAYER (throughput-intensive, persistence-critical)  │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────────────┐ │
│  │ Frontier    │  │ Search APIs │  │ Persistent State    │ │
│  │ Model       │  │ (Serp, Bing)│  │ (PostgreSQL/Redis)  │ │
│  │ (GPT-4,     │  │             │  │                     │ │
│  │  Claude)    │  │             │  │                     │ │
│  └─────────────┘  └─────────────┘  └─────────────────────┘ │
│  ┌────────────────────────────────────────────────────────┐ │
│  │  PM2 / Kubernetes Orchestration (this project's layer) │ │
│  └────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

### 4.3 When to Run What Where

| Scenario | Runs In Browser | Runs On Server |
|----------|-----------------|----------------|
| Quick autocomplete / suggestions | ✅ Local 3B model | ❌ |
| Drafting search queries | ✅ Local model | ❌ |
| Deep research (multi-step, >10 min) | ❌ (tab will freeze) | ✅ Persistent process |
| Accessing paywalled content | ❌ CORS blocked | ✅ Proxy/headless browser |
| Reasoning over >100 search results | ❌ Context window + memory | ✅ Large model + RAG |
| Operating while user is away | ❌ No background execution | ✅ PM2/scheduler |
| Private medical/legal search | ✅ No data leaves device | ❌ |
| Real-time collaborative research | Partial (sync layer) | ✅ Source of truth |

---

## 5. Implications for Our PM2 Test Harness

### 5.1 The Browser Is the Wrong Place for Long-Running Horizon Agents

**Derivation:**
1. Horizon agents must run continuously (definition).
2. Browser tabs cannot run continuously (browser architecture).
3. Therefore, horizon agents cannot run reliably in browser tabs.

**Corollary:** Browser-based agents are *session-bound*, not *horizon-bound*. They are appropriate for:
- Active user sessions (< 1 hour)
- Offline-first tasks with deferred sync
- Privacy-sensitive inference

They are NOT appropriate for:
- 24/7 monitoring agents
- Background research tasks
- Multi-day data collection

### 5.2 The Server Remains the Foundation for Horizon Agents

PM2, systemd, or Kubernetes on a server is the only production-proven way to ensure:
- Process survival across hours/days
- Automatic restart on failure
- Memory leak mitigation
- Checkpointing to durable storage
- Observable telemetry

**The browser is a client, not a host.** Our PM2 test harness validates the server-side layer that enables horizon agents. Browser-based agents are a separate, complementary concern.

### 5.3 The MCP Bridge

For web search specifically, the browser and server communicate via MCP or similar protocol:
- Browser sends: user intent, current page context, preferences
- Server sends: search results, synthesized answer, citations, next actions
- Both sides maintain: a shared event log for session continuity

This is the **Session ≠ Context Window** pattern from Anthropic [^3], applied across the network boundary.

---

## 6. References

[^3]: Anthropic (2026). "Managed Agents Add Memory."

[^31]: Ruan, C. F., et al. (2024). "WebLLM: A High-Performance In-Browser LLM Inference Engine." *arXiv:2412.15803*.

[^32]: MLC AI (2026). "WebLLM Documentation." https://github.com/mlc-ai/web-llm

[^33]: Manthan Maheshwari (2026). "Running AI in Your Browser Without a Cloud."

[^34]: Kessler (2026). "Gemma Gem." *GitHub repository*.

[^35]: RunanywhereAI (2026). "On-Device Browser Agent." *GitHub repository*.

[^36]: Mozilla.ai (2026). "3W for In-Browser AI: WebLLM + WASM + WebWorkers."

[^37]: soulofmischief (2026). "mcp-client-sdk." *GitHub repository*.

[^38]: aiagenta2z (2026). "MCP Marketplace." *GitHub repository*.
