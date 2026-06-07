# BFS-02: Builder Philosophies and Trajectories in Long-Running Agents

**Date:** 2026-06-07  
**Scope:** The people, labs, and thought processes behind the shift to persistent, autonomous agents  
**Research Phase:** Breadth-First Search (landscape mapping)  

---

## 1. The Builders

### 1.1 Shunyu Yao — OpenAI (ReAct → CUA → Deep Research)

**Background:** PhD from Princeton (Karthik Narasimhan's lab). Thesis: *Language Agents: From Next-Token Prediction to Digital Automation* [^13].

** intellectual trajectory:**
- **ReAct (ICLR 2023):** Interleaved reasoning and acting — the first widely adopted agent loop pattern [^13].
- **Tree of Thoughts (NeurIPS 2023):** Deliberate problem solving via search — agents as planners, not just reactors [^13].
- **SWE-agent (NeurIPS 2024):** Agent-computer interfaces for software engineering — the environment matters as much as the model [^13].
- **CUA / Deep Research (OpenAI, 2025–2026):** Universal computer-use agent and autonomous research [^13].

**Core insight:** Agents are not chatbots with tools. They are *digital automation systems* that require harness engineering — control, contracts, and durable state [^14].

**"The Second Half" (2025):** Yao's essay argues that the first half of AI was about model capability (scale, reasoning). The second half is about *agent infrastructure* — persistence, coordination, and long-horizon execution [^13].

---

### 1.2 Boris (Anthropic Labs) — Claude Code, MCP, Computer Use

**Background:** Led the Anthropic Labs team that built Claude Code, the Model Context Protocol (MCP), and the desktop app.

**Intellectual trajectory:**
- **Coding first:** Claude Code started as "just a little hack" — a terminal tool for developers [^15].
- **Tool use second:** MCP standardizes how models connect to external tools.
- **Computer use third:** Cowork (Jan 2026) brings autonomous desktop agents to non-technical users [^16].

**Core insight — The Anthropic Trajectory:**
> "Starting at coding, then getting to tool use, then getting to computer use has just been the way that we think about things." [^15]

This is not a product strategy — it is a **safety strategy**. Each step lets Anthropic study model behavior in constrained environments before unleashing broader capabilities.

**Management philosophy — Underfunding as leverage:**
> "If you hire great engineers, they'll figure out how to do it. [...] Don't try to cost cut at the beginning. Start by just giving engineers as many tokens as possible." [^15]

Boris argues that smaller teams forced to use AI agents produce better outcomes than larger teams. This is a first-principles rejection of "hire more people" as the solution to complexity.

**Safety philosophy — Release early to study the wild:**
> "The third layer is seeing how the model behaves in the wild. And as the model gets more sophisticated, this becomes so important because it might look very good on these first two layers but not great on the third one." [^15]

Anthropic released Claude Code early and used it internally for 4–5 months before public launch to observe real-world agent behavior.

---

### 1.3 OpenHands Team (All-Hands AI) — Event-Sourced Agent SDK

**Background:** Academic research project (NeurIPS 2024/2025) that transitioned to open-source production SDK.

**Core insight:**
> "Strict separation between core agent logic and applications is essential for maintainability; event-sourced state enables reproducibility and fault recovery; immutable component design prevents configuration drift." [^5]

**Architecture:**
- **Event-sourced state model:** Every action is an immutable event. The agent's state is a fold over events.
- **Sandboxed execution:** Code runs in isolated containers.
- **Built-in server:** REST + WebSocket APIs for remote control.
- **Three-tier testing:** Programmatic (mocked), LLM-based (real models, daily), benchmark (on-demand, expensive) [^5].

**Lesson for long-running agents:** The event log is the source of truth. The process can die and resume without losing history.

---

### 1.4 COSAI-Labs — The 30-Day Autonomous Agent Experiment

**Background:** Independent research project that ran 10 autonomous agents for 30 days on a VPS to attempt revenue generation.

**Architecture:**
```
Strategist → Builder → Researcher → Growth → Ops → Finance → Sales
(6h)      (1h)      (30m)        (30m)   (1h)  (6h)     (1h)
```

**The "Doctor System" philosophy:**
> "Every agent is responsible for diagnosing and fixing problems. The system must heal itself at every level. [...] The system must keep itself running. No one is coming to help." [^17]

**What worked:** Infrastructure self-healing (PM2 restarts, cron recreation, git conflict resolution).
**What failed:** The system was "very good at healing itself and very bad at recognizing when it should stop." [^17]

**Key insight for PM2 users:** Process managers keep agents alive, but they cannot encode judgment about *whether* the agent should continue.

---

### 1.5 Independent Builders — Open Source Ecosystem

| Builder / Project | Contribution | Philosophy |
|-------------------|-------------|------------|
| **iFurySt** — `open-computer-use` | Open-source CUA as MCP | "Non-intrusive CUA can be built on top of Accessibility" [^18] |
| **Kortix** — `agent-cu` | Accessibility-based control, zero tokens per click | Deterministic > vision-based for production agents [^19] |
| **Nick Nemeth** — AI hedge fund | Non-programmer building with Claude Code | "The AI is the leverage. You are still the edge." [^20] |
| **Simon Willison** | Independent critic and cataloguer | Skepticism of vendor claims; emphasis on security [^21] |

---

## 2. Convergent Architectural Patterns

Across all builders, five patterns have converged:

### Pattern 1: The Harness Layer

From OpenAI research on Natural-Language Agent Harnesses (NLAH) [^14]:

```
Harness = Control (decomposition + scheduling)
        + Contracts (artifacts + gates + stop conditions)
        + State (what persists across steps)
```

The harness is the orchestration layer that governs multiple model/agent calls. It is *not* the model — it is the scaffold around the model.

### Pattern 2: Session ≠ Context Window

From Anthropic's Managed Agents architecture [^3]:

```
Session log (append-only, durable, outside context window)
    ↓
Orchestration loop (stateless, rebootable)
    ↓
Sandbox (cattle, replaceable)
```

The session log lives outside the model's context. The model interrogates it via `getEvents()`. This avoids irreversible compaction decisions.

### Pattern 3: Agent = Persistence + Model + Tools + Coordination

From Agent Commons [^11]:

This decomposition enables:
- **Fault tolerance:** One component fails, others continue.
- **Specialization:** Swap the model without changing tools.
- **Incremental deployment:** Add one agent at a time.

### Pattern 4: Skills > Prompts

From Anthropic's Skills framework [^22]:

> "Skills transform Claude from a general-purpose agent into a specialized agent equipped with procedural knowledge that no model can fully possess."

Skills are operational systems (Python scripts, file naming conventions, knowledge graphs) — not prompt text. This is the shift from "tell the model what to do" to "give the model a system to operate within."

### Pattern 5: Self-Healing Infrastructure

From COSAI-Labs [^17] and AutoGPT [^23]:

- PM2 auto-restart for process crashes
- Cron recreation for scheduler death
- Git auto-commit for conflict resolution
- Health-check loops for silent failures

The infrastructure layer must assume *no human is watching*.

---

## 3. Where It Is Heading

### 3.1 From Assistive to Autonomous

| Era | Paradigm | Example |
|-----|----------|---------|
| 2023 | Chatbot with tools | ChatGPT plugins |
| 2024 | Coding agent | Claude Code, Cursor |
| 2025 | Computer-use agent | CUA, Operator |
| 2026 | Outcome-driven automation | Claude Cowork, Codex CLI |
| 2027+ | Persistent multi-agent swarms | Self-coordinating agent networks |

The shift is from "AI helps you do work" to "AI does work while you do something else."

### 3.2 From Ephemeral to Persistent

The single biggest complaint about AI agents: they forget everything between sessions [^3]. The solutions converging:

- **Filesystem-mounted memory** (Anthropic)
- **Event-sourced logs** (OpenHands)
- **Knowledge graphs** (mnemo, Denote-Org)
- **Versioned memory stores** (Claude Cowork projects)

### 3.3 From Cloud to Local

Tensions in the ecosystem:
- **Managed services** (Anthropic, Google): Easier, but vendor lock-in.
- **Self-hosted / local-first** (OpenHands, mnemo, Hermes): Harder, but portable and private.

The open-source community is building the local-first alternative to every managed service.

### 3.4 From Vision to Accessibility

Two competing approaches to computer use:

| Approach | Pros | Cons |
|----------|------|------|
| Vision-based (screenshots) | Universal, any app | Expensive (~1500 tokens/click), non-deterministic |
| Accessibility-based (a11y) | Zero tokens, deterministic, fast | Requires app support |

Kortix's `agent-cu` and iFurySt's `open-computer-use` bet on accessibility as the production-grade path [^18][^19].

### 3.5 From Single Agent to Swarms

Agent Commons argues that swarms win because they are composable [^11]:

> "You can't build a monolithic superintelligence iteratively. But you can add one more agent to a swarm every week."

The infrastructure challenge shifts from "keep one agent alive" to "coordinate N agents with conflicting goals."

---

## 4. Implications for Horizon Agent Testing

If we are testing long-running agents with PM2, the research tells us to validate:

1. **State recovery:** After PM2 restart, does the agent rehydrate its session from external storage?
2. **Harness integrity:** Does the orchestration loop resume from the last event, or restart from scratch?
3. **Self-healing:** Does the agent detect and recover from its own failures (infinite loops, stale state)?
4. **Resource bounds:** Does memory growth trigger graceful checkpoint + restart, not just SIGKILL?
5. **Cross-agent coordination:** If multiple PM2-managed agents interact, do they maintain consistency?

---

## 5. References

[^3]: Anthropic (2026). "Managed Agents Add Memory." *Anthropic Engineering Blog*.

[^5]: OpenHands Team (2026). "OpenHands Software Agent SDK." *arXiv:2511.03690*.

[^11]: Agent Commons (2026). "Agent Swarms vs. Monolithic Superintelligence." *agentcommons.org*.

[^13]: Yao, S. (2025). *Language Agents: From Next-Token Prediction to Digital Automation*. PhD Thesis, Princeton University. https://ysymyth.github.io/

[^14]: OpenAI / Microsoft Research (2026). "Natural-Language Agent Harnesses." *arXiv:2603.25723*.

[^15]: Boris, Anthropic Labs (2026). Interview: "The Man Who Built Claude Code Was Changed By It." *ernestchiang.com*.

[^16]: Anthropic (2026). "Claude Cowork." *Anthropic News Release* (Jan 2026).

[^17]: COSAI-Labs (2026). "Make Money 30-Day Experiment." *GitHub repository*.

[^18]: iFurySt (2026). "open-computer-use." *GitHub repository*.

[^19]: Kortix (2026). "agent-cu." *GitHub repository*.

[^20]: Nemeth, N. (2026). "AI Hedge Fund." *GitHub repository / Mispriced Assets*.

[^21]: Willison, S. (2025). "Agent Definitions." *simonwillison.net*.

[^22]: Anthropic (2025). "Equipping Agents for the Real World with Agent Skills." *Anthropic Engineering Blog*.

[^23]: AutoGPT Team. "AutoGPT: Autonomous AI Agent Framework." *GitHub repository*.
