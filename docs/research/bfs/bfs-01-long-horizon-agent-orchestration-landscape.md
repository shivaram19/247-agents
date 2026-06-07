# BFS-01: Long-Horizon Agent Orchestration Landscape

**Date:** 2026-06-07  
**Scope:** Process management and fault-tolerance for autonomous agents running indefinitely on servers  
**Research Phase:** Breadth-First Search (landscape mapping)  

---

## 1. Problem Statement

Autonomous AI agents must run for hours, days, or weeks without human intervention. Unlike traditional request/response services, horizon agents maintain internal state (memory, plans, tool outputs) that must survive crashes, restarts, and deployments. This document maps the landscape of technologies and research paradigms that address this problem.

---

## 2. Landscape Categories

### 2.1 Academic Research: Long-Horizon Agentic RL

Recent advances in LLM-powered agents have shifted from single-turn tasks to sustained multi-turn autonomy:

- **Long-horizon agentic RL** extends LLMs into multi-turn decision-making with planning, reasoning, and memory for sustained interaction in dynamic environments [^1].
- **Self-evolving agents** continuously learn from their own trajectories, requiring persistent memory engineering and post-training updates [^2].
- **Context inconsistency** across long horizons is identified as a key limiting factor — stepwise methods lose coherence when sessions extend beyond model context windows [^1].

**Implication for infrastructure:** Agents need externalized, durable memory stores that survive process restarts.

### 2.2 Industry Practice: Managed Agent Platforms

| Platform | Persistence Model | Orchestration | Pricing |
|----------|-------------------|---------------|---------|
| **Anthropic Managed Agents** (Apr 2026) | Filesystem-mounted versioned memory [^3] | Stateless loop + append-only session log | $0.08/session-hour |
| **OpenAI Agents SDK** | Externalized state via snapshotting [^4] | Self-hosted, 7 sandbox providers | Standard API |
| **Google Vertex AI Agent Engine** | Separate memory consumption line [^4] | Managed runtime on Vertex | Separate lines |
| **OpenHands SDK** | Event-sourced state model [^5] | REST/WebSocket server, sandboxed execution | Open source |

**Key architectural pattern (Anthropic):**
```
Session (append-only log) + Orchestration Loop (stateless) + Sandbox (cattle)
```
The orchestration loop is intentionally stateless so it can be rebooted without data loss [^3].

### 2.3 Process Management Technologies

| Technology | Maturity | Horizon-Agent Fit | State Recovery | Observability |
|-----------|----------|-------------------|----------------|---------------|
| **PM2** | Very High (10+ yrs) | Native fork/cluster + restart + logs | Manual (external store) | Built-in monit, logrotate |
| **systemd** | Very High (Linux default) | Service units, auto-restart | Manual | journalctl |
| **Kubernetes** | Very High | Pods, HPAs, probes | PVCs, StatefulSets | Prometheus ecosystem |
| **Docker Compose** | High | Restart policies, health checks | Volumes | Container logs |
| **Supervisor** | High | Process restart | Manual | Basic web UI |
| **Ray** | High (ML-native) | Actor model, pluggable schedulers | Object store | Dashboard, telemetry |

### 2.4 Fault Tolerance Mechanisms

From distributed systems literature:

- **Checkpoint/Restart (C/R):** The canonical technique — save application state to stable storage periodically, resume from last checkpoint on failure [^6][^7].
- **Replication:** Multiple identical copies; real-time fault masking but high resource cost [^7].
- **Coordinated checkpointing:** Two-phase commit for consistent global state [^7].
- **Adaptive checkpointing:** Dynamic interval adjustment based on fault-rate prediction (Ca-Stream reduces recovery latency by 33%) [^8].
- **Decoupled architectures:** Isolate components so one failure does not cascade (Laminar for RL training, Tarragon for MoE inference) [^9][^10].

---

## 3. Key Insights

1. **State externalization is non-negotiable.** Every production-grade agent platform (Anthropic, OpenAI, OpenHands) externalizes state from the orchestration loop. PM2 restarts clear memory; agents must checkpoint to disk/DB.

2. **Decoupling beats monolithic design.** Session log ≠ orchestration loop ≠ sandbox. This mirrors the "Agent = Persistence + Model + Tools + Coordination" decomposition [^11].

3. **Process managers are the bottom layer.** PM2, systemd, and Kubernetes provide crash recovery and resource management, but they do not solve the semantic state-recovery problem. That requires application-level checkpointing.

4. **Testing long-running behavior is underserved.** Academic benchmarks focus on task completion (SWE-Bench, GAIA), not uptime, memory growth, or restart correctness. Infrastructure testing is a gap.

---

## 4. References

[^1]: Laban et al. (2025); Zhang et al. (2025); Zhou et al. (2025a). Long-horizon agentic reinforcement learning. *Multiple arXiv preprints*.

[^2]: Silver & Sutton (2025). Toward self-evolving agents. *arXiv:2602.04811*.

[^3]: Anthropic (2026). "Managed Agents Add Memory — Persistent State for AI." *Anthropic Engineering Blog* (Apr 2026). T2 industry source.

[^4]: OpenAI (2026). "OpenHands Software Agent SDK." *arXiv:2511.03690*.

[^5]: OpenHands Team (2026). "OpenHands: A Software Agent SDK with Event-Sourced State." *arXiv:2511.03690*, §3.

[^6]: Alamleh, R. & El Emam, N. N. (2024). "A Survey of Fault Tolerance Techniques in Distributed Systems." *EasyChair Preprint 15425*.

[^7]: Meroufel, B. & Balem, G. (2015). "Enhanced Coordinated Checkpointing in Distributed System." *NAUN Advances in Mechanics and Informatics*.

[^8]: Ca-Stream (2025). "Toward High-Availability Distributed Stream Computing Systems via Checkpoint Adaptation." *Concurrency and Computation: Practice and Experience*, 37(15-17).

[^9]: Laminar Team (2025). "Laminar: A Scalable Asynchronous RL Post-Training Framework." *arXiv:2510.12633*.

[^10]: Tarragon Team (2026). "Making MoE-based LLM Inference Resilient with Tarragon." *arXiv:2601.01310*.

[^11]: Agent Commons (2026). "Agent Swarms vs. Monolithic Superintelligence." *agentcommons.org*.
