# DFS-01: PM2 as a Process Manager for Long-Running Horizon Agents

**Date:** 2026-06-07  
**Scope:** Deep-dive evaluation of PM2's suitability for managing autonomous agents with indefinite runtimes  
**Research Phase:** Depth-First Search (technology validation)  

---

## 1. Evaluation Criteria

Derived from the fault-tolerance literature [^6][^7] and industry practice [^3][^4]:

| Criterion | Weight | Why It Matters |
|-----------|--------|----------------|
| Crash recovery | Critical | Agents must auto-restart on uncaught exceptions |
| Memory leak mitigation | High | Long runs accumulate state; RSS growth must be bounded |
| Graceful shutdown | High | In-flight work must complete before SIGTERM |
| Observability | High | RED metrics (rate, errors, duration) for every agent |
| State externalization | High | Process restart must not lose agent memory |
| Clustering / scaling | Medium | Horizontal scaling for stateless worker agents |
| Zero-downtime deploy | Medium | Update agent code without dropping sessions |
| TCO | Medium | Single-node test harness should be near-zero cost |

---

## 2. PM2 Feature Analysis

### 2.1 Crash Recovery: `autorestart` and Restart Policies

PM2's default behavior is instant restart on crash. For horizon agents, we configure:

```js
autorestart: true,           // Always restart
max_restarts: 10,            // Circuit breaker: stop after N rapid restarts
min_uptime: '10s',           // Only count if process lived < 10s
restart_delay: 3000,         // Base delay before restart
exp_backoff_restart_delay: 100, // Exponential backoff multiplier
```

**First-Principles Analysis:** This implements a **reactive fault-tolerance** pattern [^6]. The circuit breaker (`max_restarts`) prevents infinite restart loops — a form of load shedding that mirrors the "fail-fast" principle in distributed systems.

**Gap:** PM2 does not distinguish between recoverable errors (transient) and permanent errors (buggy code). The agent must implement its own error taxonomy.

### 2.2 Memory Leak Mitigation: `max_memory_restart`

```js
max_memory_restart: '256M',  // Restart if RSS exceeds threshold
```

PM2 polls memory usage every 30 seconds. When exceeded, it sends SIGTERM, waits `kill_timeout`, then SIGKILL.

**Academic Context:** Adaptive checkpointing research shows that fixed-interval restarts are suboptimal — better to trigger based on observed fault rates or resource pressure [^8]. PM2's fixed threshold is a pragmatic approximation.

**Gap:** PM2 does not trigger V8 heap snapshots before restart. For debugging leaks, the agent must handle SIGUSR2 or pre-emptively write snapshots.

### 2.3 Graceful Shutdown

```js
kill_timeout: 5000,          // Wait 5s for graceful exit
```

Agent code must implement:
```js
process.on('SIGTERM', async () => {
  await checkpointState();   // Write state to disk/DB
  await drainQueue();        // Finish in-flight work
  process.exit(0);
});
```

**Research Backing:** Coordinated checkpointing requires all processes to reach a consistent state before shutdown [^7]. For a single-agent process, this reduces to: (1) stop accepting new work, (2) flush buffers, (3) write checkpoint, (4) exit.

### 2.4 Observability

PM2 provides:
- `pm2 monit` — real-time CPU/memory dashboard
- `pm2 logs` — aggregated log tailing
- `pm2 describe <name>` — process details including restart count
- Programmatic API: `pm2.connect()` + `pm2.list()`

**Gap:** No native RED metric export. For a test harness, we bridge this by:
1. Structured JSON logging from agents (machine-parseable)
2. A test script that polls `pm2.list()` and computes restart rates, memory growth
3. Log rotation via `pm2-logrotate` module

### 2.5 Cluster Mode vs. Fork Mode

| Mode | Use Case | Horizon-Agent Suitability |
|------|----------|---------------------------|
| **Cluster** | Load-balanced HTTP/WebSocket servers | Good for stateless tool-executor workers |
| **Fork** | Independent processes | Required for stateful agents with unique identity |

**Decision:** Use `fork` for all horizon agents in this test harness. Cluster mode shares ports and assumes statelessness, which conflicts with agent identity.

---

## 3. Comparative Analysis

### PM2 vs. systemd

| Dimension | PM2 | systemd |
|-----------|-----|---------|
| Auto-restart | Yes | Yes (`Restart=always`) |
| Memory limit restart | Yes | No (requires OOM killer) |
| Cluster mode | Yes (built-in) | No |
| Log rotation | Yes (module) | No (requires logrotate) |
| Cross-platform | Yes (Linux, macOS, Windows) | Linux only |
| Node.js-native | Yes | No |
| Ecosystem | Rich (modules, dashboard) | OS-integrated |

**Verdict:** PM2 wins for Node.js agent test harnesses. systemd is simpler but lacks cluster-mode and built-in monitoring.

### PM2 vs. Kubernetes

| Dimension | PM2 | Kubernetes |
|-----------|-----|------------|
| Setup complexity | Single binary | Cluster required |
| Health probes | Basic (uptime-based) | Liveness + readiness |
| Stateful workloads | Manual PVC management | StatefulSets, PVCs |
| Observability | Basic | Prometheus + Grafana |
| Scalability | Single node | Multi-node |

**Verdict:** Kubernetes is overkill for a single-node test harness. PM2 provides sufficient primitives without cluster overhead.

---

## 4. Risk Assessment

| Risk | Severity | Mitigation |
|------|----------|------------|
| State loss on restart | High | Agent checkpoints to SQLite/Redis on SIGTERM |
| Silent failure (process up but unresponsive) | Medium | Test script polls for heartbeat logs |
| Memory threshold too aggressive | Medium | Calibrate `max_memory_restart` per agent |
| Log disk exhaustion | Medium | `pm2-logrotate` with size limits |
| PM2 daemon failure | Low | `pm2 startup` for boot recovery |

---

## 5. Conclusion

PM2 is a **sufficient and pragmatic** choice for a single-node horizon-agent test harness. It provides:
- Crash recovery with circuit-breaker semantics
- Memory-limit restarts for leak mitigation
- Graceful shutdown hooks
- Programmatic monitoring APIs

Its primary gap — semantic state recovery — must be bridged at the application layer via checkpointing, consistent with the decoupled architecture pattern from Anthropic and OpenHands.

---

## 6. References

[^3]: Anthropic (2026). "Managed Agents Add Memory." *Anthropic Engineering Blog*.

[^4]: OpenHands Team (2026). "OpenHands Software Agent SDK." *arXiv:2511.03690*.

[^6]: Alamleh, R. & El Emam, N. N. (2024). "A Survey of Fault Tolerance Techniques in Distributed Systems." *EasyChair Preprint 15425*.

[^7]: Meroufel, B. & Balem, G. (2015). "Enhanced Coordinated Checkpointing in Distributed System." *NAUN AMI*.

[^8]: Ca-Stream (2025). "Toward High-Availability Distributed Stream Computing Systems via Checkpoint Adaptation." *CPE*, 37(15-17).

[^12]: LogRocket (2024). "Best practices for Node.js process management with PM2." *blog.logrocket.com* (T2 industry source).
