# Bidirectional-01: Cross-Impact of PM2 Process Management on Agent Architecture

**Date:** 2026-06-07  
**Scope:** How PM2-level decisions propagate upward to agent design and downward to infrastructure  
**Research Phase:** Bidirectional (cross-domain impact analysis)  

---

## 1. The Decoupled Agent Architecture

From industry research, the consensus architecture for durable agents is [^3][^4][^5]:

```
┌─────────────────────────────────────────┐
│  SESSION LAYER (append-only event log)  │  ← Survives everything
├─────────────────────────────────────────┤
│  ORCHESTRATION LOOP (stateless)         │  ← PM2 manages this
├─────────────────────────────────────────┤
│  SANDBOX / TOOLS (cattle)               │  ← Ephemeral, replaceable
└─────────────────────────────────────────┘
```

PM2 sits at the **orchestration layer**. Its configuration directly impacts:
- How quickly the loop recovers from crashes
- Whether in-flight tool calls are lost
- How telemetry is preserved across restarts

---

## 2. Downward Impact: PM2 → Infrastructure

### 2.1 Log Storage

PM2 writes logs to local files by default. For long-running agents:
- **Disk exhaustion risk:** Unbounded logs fill the filesystem.
- **Mitigation:** `pm2-logrotate` module with max size + retention count.
- **Cross-impact:** Log format (JSON) determines whether downstream log aggregation (e.g., ELK, Loki) can parse agent events.

### 2.2 Process Identity

PM2 assigns each process a `PM2_ID`. When a process restarts, it receives a new `PM2_ID` but retains its `name`.
- **Impact:** External systems tracking agent identity must key on `name`, not `PM2_ID`.
- **Mitigation:** Agents log a stable `agent_id` (UUID) at startup, persisted in the session layer.

### 2.3 Port Management

In `fork` mode, each agent manages its own ports. If an agent binds to a port and crashes, PM2 restarts it — but the port may remain in `TIME_WAIT`.
- **Impact:** Rapid restarts can cause `EADDRINUSE`.
- **Mitigation:** Agents use `SO_REUSEADDR` or dynamic port allocation with a registry.

---

## 3. Upward Impact: Agent Design → PM2 Config

### 3.1 Checkpoint Frequency

If agents checkpoint every 60 seconds, PM2's `max_memory_restart` can be more aggressive (agents lose at most 60s of work).
- **Trade-off:** Frequent checkpoints increase I/O overhead but reduce recovery time.
- **Academic backing:** Ca-Stream's adaptive checkpointing optimizes this interval based on fault-rate prediction [^8].

### 3.2 Statelessness of the Orchestration Loop

Anthropic's key insight: the orchestration loop must be stateless so it can be rebooted without data loss [^3]. This means:
- **No in-memory session state** in the PM2-managed process.
- **All state in external store:** SQLite, Redis, or filesystem.
- **PM2 restart becomes a non-event** from the agent's perspective — it simply rehydrates state on boot.

### 3.3 Health Check Semantics

PM2's `min_uptime` is a crude health indicator (process lived > N seconds). Agents should implement semantic health checks:
- **Heartbeat:** Log a periodic "alive" message.
- **Progress check:** Verify that work items are being consumed.
- **Test harness validation:** The test script checks for heartbeat recency, not just process existence.

---

## 4. Failure Mode Matrix

| Failure | PM2 Behavior | Agent Responsibility | Session Layer Responsibility |
|---------|-------------|---------------------|------------------------------|
| Uncaught exception | Restart process | Log error context | Persist pre-failure events |
| Memory limit exceeded | SIGTERM, then restart | Checkpoint on SIGTERM | Store checkpoint |
| Infinite loop (CPU spin) | None (process stays up) | Implement watchdog timeout | Detect stale heartbeats |
| Disk full | Log write fails | Handle ENOFS gracefully | Rotate logs aggressively |
| PM2 daemon crash | All processes orphaned | systemd fallback or manual restart | Independent persistence |
| Graceful deploy | Zero-downtime reload (cluster only) | Drain queue on SIGTERM | N/A |

---

## 5. Synthesis

PM2 is not merely a process manager — it is a **fault-tolerance primitive** in the larger agent architecture. Its configuration must be co-designed with:
1. **Agent checkpointing logic** (how state is externalized)
2. **Session layer durability** (where events are persisted)
3. **Test harness validation** (what "healthy" means)

The test harness we build must validate not just "does PM2 keep processes up?" but "does the agent recover correctly after PM2 restarts it?"

---

## 6. References

[^3]: Anthropic (2026). "Managed Agents Add Memory." *Anthropic Engineering Blog*.

[^4]: OpenHands Team (2026). "OpenHands Software Agent SDK." *arXiv:2511.03690*.

[^5]: OpenAI / Microsoft Research (2026). "Natural-Language Agent Harnesses." *arXiv:2603.25723*.

[^8]: Ca-Stream (2025). "Toward High-Availability Distributed Stream Computing Systems via Checkpoint Adaptation." *CPE*, 37(15-17).

[^9]: Laminar Team (2025). "Laminar: A Scalable Asynchronous RL Post-Training Framework." *arXiv:2510.12633*.
