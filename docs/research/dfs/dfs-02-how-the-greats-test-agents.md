# DFS-02: How the Greats Test Agents — Methodologies from Leading Labs

**Date:** 2026-06-07  
**Scope:** Testing and validation practices from Anthropic, OpenAI, OpenHands, and academic agent research  
**Research Phase:** Depth-First Search (technology validation)  

---

## 1. The Testing Philosophy of Leading Labs

### 1.1 OpenHands — Three-Tier Testing Pyramid

The OpenHands Software Agent SDK (NeurIPS 2024/2025) implements a deliberately tiered testing strategy that balances coverage, cost, and depth [^5]:

```
        ┌─────────────────────────────┐
        │  Benchmark Evaluation       │  $100–$1000/run, hours
        │  (on-demand, high-cost)     │  Academic datasets
        └─────────────────────────────┘
        ┌─────────────────────────────┐
        │  LLM-based Tests            │  $0.5–$3/run, <5 min
        │  (daily / per-PR)           │  Real models, real tools
        └─────────────────────────────┘
        ┌─────────────────────────────┐
        │  Programmatic Tests         │  Seconds, every commit
        │  (mocked LLM calls)         │  Core logic, data flow
        └─────────────────────────────┘
```

**Why this structure?**
- **Programmatic:** Catches regressions before any API cost is incurred. Mocks allow deterministic assertion of agent logic, data flow, and API contracts.
- **LLM-based:** Validates that reasoning, tool invocation, and environment stability hold with real models (Claude Sonnet, GPT-5 Mini, DeepSeek). Cost is bounded.
- **Benchmark:** Measures comprehensive capability on canonical tasks (SWE-bench, GAIA). Expensive but necessary for publication-grade claims.

**Key insight:** *You cannot test an agent with unit tests alone. You need the model in the loop, but you cannot afford the model in the loop on every commit.* [^5]

---

### 1.2 Anthropic — Real-World Deployment as Safety Lab

Boris (Anthropic Labs) on testing Claude Code before release [^15]:

> "We released Claude Code really early because we wanted to study safety and we actually used it within Anthropic for I think four or 5 months or something before we released it because we weren't really sure like this is the first agent that you know the first big agent that I think folks had released at that point."

**Testing methodology:**
1. **Internal dogfooding:** 4–5 months of daily use by Anthropic engineers before public release.
2. **Open-source sandbox:** Released the sandbox independently so others could replicate safety tests.
3. **Layered safety validation:**
   - Layer 1: Alignment + mechanistic interpretability (neuron-level)
   - Layer 2: Red-teaming in synthetic environments ("petri dish")
   - Layer 3: In-the-wild behavior observation ("the model might look good on layers 1–2 but not on 3")

**Why this approach?** Anthropic treats deployment as a *safety experiment*. The only way to test an agent that "acts in the world" is to let it act in a constrained world first.

---

### 1.3 OpenAI / CUA — Red-Teaming at Scale

OpenAI's Computer-Using Agent (CUA) testing includes [^24]:

- **Adversarial chaos engineering:** Simulating exploit chains, lateral movement, privilege escalation.
- **Prompt injection resilience:** Automated detection + human review pipelines to identify suspicious patterns.
- **Monitoring layer:** A separate model monitors execution and pauses if suspicious content is detected.
- **Cautious navigation:** The CUA model is trained to identify and ignore prompt injections.

**Key insight:** *Safety is not a property you verify once. It is a continuous detection pipeline.*

---

### 1.4 Academic Community — Statistical Rigor

Across agent benchmarking papers (2025–2026), the convergent statistical practices are [^25][^26][^27]:

| Practice | Why It Matters |
|----------|----------------|
| **Wilson 95% CIs** on per-pair success rates | Exact binomial confidence intervals, not normal approximations |
| **Fisher exact tests** with Benjamini-Hochberg FDR control | Proper handling of multiple comparisons |
| **Bootstrap standard deviation** | Distribution-free variance estimation for non-normal metrics |
| **Mean ± std across 3+ independent runs** | Reproducibility against seed/latency variance |
| **Temperature = 0** for classifier/judge calls | Minimizes stochastic variation in evaluation |
| **Cross-agent validation** | Multiple independent agents (Codex, Claude, Gemini) start from scratch to eliminate researcher bias |

**Cross-agent validation example:** In prompt-improvement studies, three independent agents (Codex CLI, Gemini Code Agent, Claude Code) received identical instructions. All used the same classifier (GPT-5.2, temperature=0) for comparability [^25].

---

## 2. Testing Taxonomy for Long-Running Agents

### 2.1 NIST AI Risk Management Framework (Agentic AI Adaptation)

From the AI Risk Management Framework's agentic AI testing procedures [^28]:

**Stress Testing:**
- **Load Stress:** Progressively increase request volume beyond expected peak
- **Resource Exhaustion:** Test behavior when compute, memory, storage, or network are constrained
- **Dependency Failure:** Test when upstream APIs or services become unavailable
- **Extended Operation:** Test over continuous operation to identify memory leaks, resource accumulation, performance degradation
- **Recovery Testing:** Restart time, state restoration accuracy, data integrity after unplanned shutdown

**Documented outputs:** Maximum sustainable load, degradation onset point, complete failure point, recovery time objectives.

**Edge-Case Testing:**
- **Autonomy Boundary Testing:** Scenarios designed to trigger autonomy violations
- **Cascading Failure Simulation:** Failure of individual agents, verify graceful degradation
- **Coordination Breakdown:** Inter-agent communication fails, message order disrupted
- **Context Manipulation:** Prompt injection, memory poisoning
- **Goal Conflict:** Agent goals conflict with safety constraints

### 2.2 Containerized Evaluation Harness

Across academic benchmarks (SWE-bench, TerminalWorld, RepoZero, PaperBench), the standard protocol is [^26][^27][^29]:

1. **Containerized environment:** Each agent runs in an isolated Docker container.
2. **Uniform execution budget:** Wall-clock timeout (e.g., 6 hours) + iteration limit (e.g., 500).
3. **Binary PASS/FAIL signal:** Verification test runs on the agent's final patch/artifact.
4. **No hints:** Agent receives only the problem statement, no ground-truth guidance.
5. **Deterministic judge:** LLM-as-judge uses temperature=0 for reproducibility.

---

## 3. What the Greats Measure (and Why)

### 3.1 Performance Metrics

| Metric | Used By | Why |
|--------|---------|-----|
| **Pass@1** | SWE-bench, RepoZero | Binary task success — unambiguous |
| **Cohen's Kappa** | Cross-agent validation | Inter-rater agreement for subjective evaluations |
| **Node coverage rate** | SaaSBench | Proportion of validation nodes reaching "Passed" state |
| **Cost efficiency** ($/score) | SaaSBench, PaperBench | TCO-aware comparison |
| **Time efficiency** (min/score) | SaaSBench, PaperBench | Wall-clock throughput |
| **Resolve rate** | Orchard-SWE, SWE-bench | % of tasks fully completed |

### 3.2 Infrastructure Metrics (Our Domain)

The greats focus on *task completion*, but for *long-running infrastructure*, the critical metrics are:

| Metric | Source | Why It Matters |
|--------|--------|----------------|
| **MTBF** (Mean Time Between Failures) | Fault tolerance literature [^6] | How long agents run before crashing |
| **Recovery Time Objective** | NIST AI RMF [^28] | Time from failure to full operation |
| **State restoration accuracy** | NIST AI RMF [^28] | Whether checkpoint recovery is lossless |
| **Degradation onset point** | NIST AI RMF [^28] | When performance starts declining under load |
| **Memory growth rate** | Extended operation testing [^28] | Slope of RSS over time — leak detection |
| **Heartbeat staleness** | Our harness | Whether "online" process is actually making progress |

---

## 4. Why They Test This Way

### Reason 1: Agents Are Non-Deterministic

Unlike traditional software, agent behavior depends on:
- LLM sampling (temperature, top-p)
- Tool output variation
- Environment state drift
- Timing and race conditions

**Implication:** Single-run pass/fail is meaningless. You need *statistical replication* with confidence intervals.

### Reason 2: The Harness Matters More Than the Model

OpenHands research shows: "The gains are largest for models that get explicit typed tool schemas" [^30]. Claude Code and Codex CLI outperform generic API calls because their *harness* (tool schemas, error handling, retry logic) is optimized.

**Implication:** Testing must validate the *entire harness*, not just the model.

### Reason 3: Failure Modes Are Emergent

COSAI-Labs discovered: "The system was very good at healing itself and very bad at recognizing when it should stop" [^17].

**Implication:** You cannot enumerate all failure modes. You need *chaos engineering* — injecting random faults and observing emergent behavior.

### Reason 4: Safety Is Context-Dependent

OpenAI's CUA safety card: "Prompt injection is unlikely to ever be fully solved" [^24]. Anthropic's Opus 4.6 report: "too eager ... sending emails, using auth tokens" [^24].

**Implication:** Safety testing is not a checkbox. It is a continuous monitoring pipeline with adversarial red-teaming.

---

## 5. Implications for Our PM2 Test Harness

Based on the greats' practices, our test harness should evolve to include:

1. **Tiered testing:** Fast programmatic checks + longer LLM-in-the-loop tests + benchmark runs
2. **Statistical replication:** Run N trials, report mean ± std with confidence intervals
3. **Fault injection:** Randomly kill processes, exhaust memory, break dependencies
4. **Extended operation:** Run for hours/days, measure degradation curves
5. **Recovery validation:** Verify checkpoint restoration accuracy after SIGKILL vs SIGTERM
6. **Cross-agent consistency:** Multiple agent types should maintain coherent shared state
7. **Deterministic judge:** Test assertions should be algorithmic, not subjective

---

## 6. References

[^5]: OpenHands Team (2026). "OpenHands Software Agent SDK." *arXiv:2511.03690*, §5.1.

[^6]: Alamleh & El Emam (2024). "A Survey of Fault Tolerance Techniques in Distributed Systems."

[^15]: Boris, Anthropic Labs (2026). Interview transcript. *ernestchiang.com*.

[^17]: COSAI-Labs (2026). "Make Money 30-Day Experiment."

[^24]: Domain-Conditioned Safety in Frontier Computer-Using Agents (2026). *arXiv:2606.05233*.

[^25]: Cross-Agent Validation Study (2026). *arXiv:2603.27440*, §5.

[^26]: SaaSBench (2026). *arXiv:2605.17526*.

[^27]: TerminalWorld (2026). *arXiv:2605.22535*.

[^28]: AI Risk Management Framework — Agentic AI Testing (2026). *NIST-adjacent guidance document*.

[^29]: RepoZero (2026). *arXiv:2605.07122*.

[^30]: RoadmapBench (2026). *arXiv:2605.15846*, §5.4.
