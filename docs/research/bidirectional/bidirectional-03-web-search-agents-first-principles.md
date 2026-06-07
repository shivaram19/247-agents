# Bidirectional-03: Web Search Agents — First-Principles Deconstruction

**Date:** 2026-06-07  
**Scope:** Why do web search agents need to be long-running, and why is PM2 the right infrastructure?  
**Research Phase:** First-principles thinking applied to the original goal  

---

## 1. The Axioms

### Axiom 1: Information on the web is distributed, not centralized
No single query returns everything. The web is a graph. Deep research requires traversing edges (links, citations, related queries).

### Axiom 2: Web pages are volatile
Pages change, disappear, or return errors. A search agent must handle transient failures as a normal operating condition, not an exception.

### Axiom 3: Search APIs and scrapers are rate-limited
Google, Bing, SerpAPI, and even target websites enforce rate limits. A deep research task that requires 50 page reads cannot complete in one burst. It must pace itself over time.

### Axiom 4: Reasoning over search results is compute-intensive
Embedding, chunking, retrieving, and synthesizing across dozens of sources requires model inference. This accumulates state (context, embeddings, findings) that must survive crashes.

### Axiom 5: The user is not always present
A research agent given a task like "compile a comprehensive report on X" may need hours. The user should not keep a browser tab open. The agent must run independently.

---

## 2. Deriving the Architecture from Axioms

### 2.1 Why Long-Running?

From Axiom 1 + Axiom 3 + Axiom 4:
- Deep research = many queries + many pages + synthesis
- Rate limits enforce pacing (e.g., 1 query per second)
- 50 queries × 1s + page fetch + parse + embed + reason = hours of wall-clock time

**Conclusion:** The agent cannot be a request/response handler. It must be a persistent process with an internal event loop that schedules work over time.

### 2.2 Why Process Management (PM2)?

From Axiom 2 + Axiom 4 + Axiom 5:
- Pages fail → agent crashes if unhandled
- State accumulates → memory grows → OOM
- User is away → no one to restart a dead agent
- Multiple research tasks → need parallel agents

PM2 provides:
- `autorestart` → survive page-fetch crashes
- `max_memory_restart` → prevent OOM from accumulated embeddings
- `fork` mode → each agent has isolated state and identity
- `pm2 logs` → observe what the agent is researching
- `instances: N` → parallel research tasks

### 2.3 Why Checkpointing?

From Axiom 1 + Axiom 4:
- If the agent dies after reading 40 of 50 pages, it must resume from page 41
- Re-embedding already-processed pages is wasteful
- Research findings are the accumulated state

Checkpoint stores:
- Queries already issued
- Pages already fetched and embedded
- Intermediate synthesis / notes
- Next planned action

### 2.4 Why Structured Logging?

From Axiom 5:
- User returns after 3 hours and asks: "What did my agent find?"
- Logs are the audit trail of the research process
- Each search, each page read, each synthesis step is an event

---

## 3. The Web Search Agent as a State Machine

```
[QUEUED] ──(start)──► [SEARCHING] ──(results)──► [READING]
                                            │
                                            ▼
[COMPLETE] ◄──(synthesize)── [SYNTHESIZING] ◄──(extract)
    │
    ▼
[REPORTED]
```

Each state transition is an event. Events are logged. State is checkpointed.

If the process restarts, it reads the last checkpoint and resumes from its current state.

---

## 4. Failure Modes (Derived)

| Failure | Root Cause | PM2 Mitigation | Agent Mitigation |
|---------|-----------|----------------|------------------|
| Process crash | Unhandled exception from fetch/parse | `autorestart` | Try/catch + retry with backoff |
| OOM | Accumulated embeddings/context | `max_memory_restart` | Checkpoint before SIGTERM |
| Stuck agent | Infinite loop (keep searching, never synthesize) | None (process stays up) | Heartbeat + progress check in test harness |
| Silent failure | All pages 404, agent logs errors but stays alive | None | Test harness checks for progress (pages read / findings produced) |
| Rate limit | Too many requests too fast | None | Agent implements token bucket / exponential backoff |
| Bot detection | CAPTCHA or block page | None | Agent detects blocks, reports, pauses |

---

## 5. What "Checking" Means for Web Search Agents

The original goal: "running agents in server for long period and checking."

"Checking" is not just "is the process up?" It is:

1. **Progress check:** Is the agent reading pages and producing findings?
2. **Quality check:** Are the findings non-empty and coherent?
3. **Efficiency check:** Is the agent rate-limiting itself appropriately?
4. **Recovery check:** After restart, does it resume from the right place?
5. **Resource check:** Is memory bounded? Are logs being written?

These are semantic checks, not just process checks.

---

## 6. Conclusion: The Right Agent Design

A web search agent managed by PM2 should be:

- **Event-loop driven** (not request/response)
- **Resilient to network failures** (retry, backoff, circuit breaker)
- **State-externalizing** (checkpoint after every page read)
- **Observable** (structured logs: search_query, page_fetched, extraction, synthesis)
- **Resource-bounded** (memory limit triggers graceful checkpoint + restart)
- **Progress-measurable** (test harness counts pages, findings, searches over time)
