# ADR-001: PM2 as Horizon Agent Test Harness

**Date:** 2026-06-07  
**Status:** Approved (Council of Ten Consensus)  
**Scope:** `247-agents` workspace  

---

## Context

We need to validate long-running behavior of autonomous agents before production deployment. Unlike request/response services, horizon agents maintain state across indefinite durations and must survive crashes, memory leaks, and restarts without losing semantic progress. This ADR records the decision to use PM2 as the process-management layer for a single-node test harness.

## Decision

Use PM2 in `fork` mode with structured JSON logging, memory-limit restarts, graceful shutdown handlers, and application-level checkpointing.

## Consequences

### Positive
- **Fast setup:** Single binary, zero cluster overhead.
- **Built-in primitives:** Auto-restart, memory limits, log rotation, programmatic monitoring.
- **Node.js-native:** Direct alignment with our agent runtime.

### Negative
- **No semantic state recovery:** PM2 restarts clear memory. Agents must checkpoint to external store.
- **No native Prometheus export:** Metrics must be derived from logs or PM2's programmatic API.
- **Single-node only:** Horizontal scaling requires Kubernetes or similar.

## Alternatives Considered

| Alternative | Why Rejected |
|-------------|--------------|
| systemd | No cluster mode, no built-in monitoring, Linux-only |
| Kubernetes | Overkill for single-node test harness; cluster setup dominates agent testing time |
| Docker Compose | Adds container overhead without benefit for this test scope |
| Ray | ML-native but heavier than PM2; better for compute-heavy training, not lightweight agent loops |

## References

- [^1]: PM2 Documentation (2025). https://pm2.keymetrics.io/
- [^3]: Anthropic (2026). "Managed Agents Add Memory."
- [^6]: Alamleh & El Emam (2024). "A Survey of Fault Tolerance Techniques in Distributed Systems."
- [^12]: LogRocket (2024). "Best practices for Node.js process management with PM2."
