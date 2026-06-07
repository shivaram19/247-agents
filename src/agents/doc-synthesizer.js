/**
 * Documentation Synthesizer Agent
 *
 * Generates intention-aligned architecture documentation for the 247-agents system.
 *
 * Core principle: Every agent has an INTENTION (a "why"). Documentation must
 * be organized around intentions, not file paths. Each file's role is defined
 * by how it serves its agent's intention.
 *
 * Output: docs/auto-reports/INTENTION-ARCHITECTURE.md
 *
 * Architecture: Follows the same loop + checkpoint + control pattern as other agents.
 */
const fs = require('fs');
const path = require('path');
const { Logger } = require('../utils/logger');
const { saveCheckpoint, loadCheckpoint } = require('../utils/checkpoint');
const { isPaused } = require('../utils/control');
const { chat } = require('../utils/openai-client');

const SYNTHESIS_INTERVAL_MS = parseInt(process.env.SYNTHESIS_INTERVAL_MS || '1800000', 10);
const REPORTS_DIR = path.join(process.cwd(), 'docs', 'auto-reports');
const CHECKPOINT_DIR = path.join(process.cwd(), '.checkpoints');
const CONTROL_DIR = path.join(process.cwd(), '.control');
const SRC_DIR = path.join(process.cwd(), 'src');

const logger = new Logger('DocSynthesizer');
let isRunning = true;
let isSynthesizing = false;

let state = {
  cycles: 0,
  reportsGenerated: 0,
  lastReportAt: null,
  lastFileCount: 0,
};

const restored = loadCheckpoint(logger.agentId);
if (restored) {
  state = { ...state, ...restored.state };
  logger.info('State restored', { reportsGenerated: state.reportsGenerated, lastReportAt: state.lastReportAt });
}

function ensureReportsDir() {
  if (!fs.existsSync(REPORTS_DIR)) fs.mkdirSync(REPORTS_DIR, { recursive: true });
}

function readCheckpoint(agentId) {
  const file = path.join(CHECKPOINT_DIR, `${agentId}.json`);
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function readFileHead(filePath, maxLines = 60) {
  if (!fs.existsSync(filePath)) return null;
  const content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split('\n').slice(0, maxLines);
  return lines.join('\n');
}

function listSourceFiles(dir, base = '') {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = path.join(base, entry.name);
    if (entry.isDirectory()) {
      results.push(...listSourceFiles(path.join(dir, entry.name), rel));
    } else if (/\.(js|json|html|md|nginx)$/.test(entry.name)) {
      results.push(rel);
    }
  }
  return results;
}

function redactSensitive(text) {
  return text
    .replace(/sk-[a-zA-Z0-9]{20,}/g, 'sk-***')
    .replace(/\/home\/[^\/]+/g, '~');
}

async function synthesizeAgentIntention(agentName, sourceFiles, checkpoint) {
  // Build context: source code + runtime state
  const fileSnippets = sourceFiles.map(f => {
    const fp = path.join(SRC_DIR, f);
    const head = readFileHead(fp, 50);
    return `--- FILE: ${f} ---\n${redactSensitive(head || '')}`;
  }).join('\n\n');

  const runtime = checkpoint ? JSON.stringify(checkpoint.state, null, 2).slice(0, 1500) : 'No checkpoint found.';

  const systemPrompt = `You are an expert software architect documenting a multi-agent system.
Your task is to infer the INTENTION of an agent from its source code and runtime state.

An "intention" is the WHY — the fundamental purpose this agent exists.
A "goal alignment" is the HOW — how this agent connects to the larger system.

Be concise, insightful, and grounded in evidence from the code. Do not hallucinate.`;

  const userPrompt = `Analyze the following agent and produce a structured summary.

## Agent Name
${agentName}

## Source Code (first 50 lines per file)
${fileSnippets}

## Runtime State (from checkpoint)
${runtime}

---

Produce EXACTLY this markdown structure (no extra preamble):

### Intention
[1-2 sentences: What is this agent's fundamental purpose? What problem does it solve?]

### Goal Alignment
[1-2 sentences: How does this agent connect to other agents? What is its role in the larger pipeline?]

### Key Behaviors
[Bullet list of 3-5 concrete behaviors this agent exhibits, with evidence from the code]

### Files Serving This Intention
| File | Role in Intention |
|------|-------------------|
[For each file, 1 sentence on how it serves the agent's intention]`;

  const response = await chat([{ role: 'user', content: userPrompt }], systemPrompt);
  return response ? response.content : `### Intention\n${agentName} performs work within the 247-agents system.\n`;
}

async function buildIntentionArchitecture() {
  logger.info('Building intention-aligned architecture document');

  // Map agents to their source files
  const allFiles = listSourceFiles(SRC_DIR);
  const agents = [
    { name: 'SearchAgent', files: allFiles.filter(f => f.includes('search-agent') || (f.includes('search') && f.includes('agent'))) },
    { name: 'ExtractorAgent', files: allFiles.filter(f => f.includes('extractor-agent')) },
    { name: 'ResearchCoordinator', files: allFiles.filter(f => f.includes('research-coordinator') || f.includes('coordinator')) },
    { name: 'KnowledgeAgent', files: allFiles.filter(f => f.includes('knowledge-agent') || f.includes('knowledge-db')) },
    { name: 'AgentGateway', files: allFiles.filter(f => f.includes('gateway') || f.includes('dashboard')) },
    { name: 'DocSynthesizer', files: allFiles.filter(f => f.includes('doc-synthesizer')) },
  ];

  // Shared infrastructure files that don't belong to a single agent
  const infraFiles = allFiles.filter(f => {
    return !agents.some(a => a.files.includes(f)) &&
           (f.includes('utils/') || f.includes('logger') || f.includes('checkpoint') || f.includes('control') || f.includes('openai-client') || f.includes('content-compressor'));
  });

  // Generate per-agent intention sections
  const sections = [];
  for (const agent of agents) {
    if (agent.files.length === 0) continue;
    const checkpoint = readCheckpoint(`${agent.name}-0`);
    logger.info(`Synthesizing intention for ${agent.name}`, { fileCount: agent.files.length });
    const intention = await synthesizeAgentIntention(agent.name, agent.files, checkpoint);
    sections.push({ name: agent.name, intention, checkpoint });
  }

  // Build the full document
  const docParts = [];
  docParts.push(`# 247-Agents: Intention-Driven Architecture`);
  docParts.push(`*Auto-generated by DocSynthesizer on ${new Date().toISOString()}*`);
  docParts.push('');

  // System-level intention
  docParts.push(`## System-Level Intention`);
  docParts.push(`> 247-Agents is a multi-agent research system that autonomously discovers, extracts, indexes, and synthesizes information from the web and local filesystem into a queryable knowledge base, accessible via a real-time dashboard with RAG-powered chat.`);
  docParts.push('');

  // Data flow
  docParts.push(`## Agent Pipeline (Data Flow)`);
  docParts.push('```');
  docParts.push('SearchAgent    → discovers URLs & topics');
  docParts.push('     ↓');
  docParts.push('ExtractorAgent → fetches & parses content');
  docParts.push('     ↓');
  docParts.push('KnowledgeAgent → chunks, embeds, indexes to SQLite');
  docParts.push('     ↓');
  docParts.push('AgentGateway   → serves dashboard, WebSocket state, RAG chat');
  docParts.push('     ↑');
  docParts.push('ResearchCoordinator → monitors all agents, produces findings');
  docParts.push('     ↑');
  docParts.push('DocSynthesizer → documents intentions, generates this report');
  docParts.push('```');
  docParts.push('');

  // Per-agent sections
  for (const s of sections) {
    docParts.push(`---`);
    docParts.push(`## Agent: ${s.name}`);
    docParts.push('');
    docParts.push(s.intention);
    docParts.push('');

    if (s.checkpoint && s.checkpoint.state) {
      const st = s.checkpoint.state;
      docParts.push(`### Runtime State (from checkpoint ${s.checkpoint.savedAt})`);
      const metrics = [];
      if (st.queriesIssued !== undefined) metrics.push(`- Queries issued: ${st.queriesIssued}`);
      if (st.resultsReceived !== undefined) metrics.push(`- Results received: ${st.resultsReceived}`);
      if (st.errors !== undefined) metrics.push(`- Errors: ${st.errors}`);
      if (st.pagesFetched !== undefined) metrics.push(`- Pages fetched: ${st.pagesFetched}`);
      if (st.totalItems !== undefined) metrics.push(`- Total items extracted: ${st.totalItems}`);
      if (st.cycles !== undefined) metrics.push(`- Cycles completed: ${st.cycles}`);
      if (st.findings !== undefined) metrics.push(`- Findings produced: ${st.findings.length}`);
      if (st.scanCount !== undefined) metrics.push(`- Scans completed: ${st.scanCount}`);
      if (st.filesIndexed !== undefined) metrics.push(`- Files indexed: ${st.filesIndexed}`);
      if (metrics.length > 0) {
        docParts.push(metrics.join('\n'));
      } else {
        docParts.push('- Agent state available but no numeric metrics.');
      }
      docParts.push('');
    }
  }

  // Shared infrastructure section
  if (infraFiles.length > 0) {
    docParts.push(`---`);
    docParts.push(`## Shared Infrastructure`);
    docParts.push(`> Files that serve the entire system, not a single agent.`);
    docParts.push('');
    docParts.push(`| File | Role |`);
    docParts.push(`|------|------|`);
    for (const f of infraFiles) {
      const fp = path.join(SRC_DIR, f);
      const head = readFileHead(fp, 15);
      // Try to extract a one-line description from the JSDoc comment
      const descMatch = head && head.match(/\*\s+([^\*\n].{10,200})/);
      const desc = descMatch ? descMatch[1].trim() : 'Shared utility / infrastructure';
      docParts.push(`| \`${f}\` | ${desc} |`);
    }
    docParts.push('');
  }

  // Config & deployment
  docParts.push(`---`);
  docParts.push(`## Configuration & Deployment`);
  docParts.push(`| File | Purpose |`);
  docParts.push(`|------|---------|`);
  docParts.push(`| \`ecosystem.config.js\` | PM2 process orchestration: defines all agents, intervals, memory limits |`);
  docParts.push(`| \`package.json\` | Node.js dependencies: pino, tail, better-sqlite3, openai, ws |`);
  const nginxConfig = fs.existsSync('/etc/nginx/sites-available/brain.trelolabs.com');
  if (nginxConfig) {
    docParts.push(`| \`/etc/nginx/sites-available/brain.trelolabs.com\` | Nginx reverse proxy: HTTPS termination, WebSocket upgrade, SSL |`);
  }
  docParts.push('');

  // Footer
  docParts.push(`---`);
  docParts.push(`*This document was generated automatically by the DocSynthesizer agent. It reflects the intentions inferred from source code and runtime state at the time of generation. For the latest state, reload the dashboard at https://brain.trelolabs.com*`);

  return docParts.join('\n');
}

async function buildTelemetryReport() {
  // Quick telemetry summary (lighter weight than full intention synthesis)
  const agentStates = {};
  if (fs.existsSync(CHECKPOINT_DIR)) {
    for (const file of fs.readdirSync(CHECKPOINT_DIR)) {
      if (!file.endsWith('.json')) continue;
      const agentId = file.slice(0, -5);
      const data = readCheckpoint(agentId);
      if (data) agentStates[agentId] = data;
    }
  }

  const lines = [];
  lines.push(`# 247-Agents Telemetry Snapshot`);
  lines.push(`*Generated: ${new Date().toISOString()}*`);
  lines.push('');
  lines.push(`| Agent | Status | Key Metrics |`);
  lines.push(`|-------|--------|-------------|`);
  for (const [agentId, data] of Object.entries(agentStates)) {
    const s = data.state || {};
    let metrics = [];
    if (s.queriesIssued !== undefined) metrics.push(`${s.queriesIssued} queries, ${s.errors || 0} errs`);
    if (s.pagesFetched !== undefined) metrics.push(`${s.pagesFetched} pages, ${s.totalItems || 0} items`);
    if (s.cycles !== undefined) metrics.push(`${s.cycles} cycles, ${s.stallWarnings || 0} stalls`);
    if (s.scanCount !== undefined) metrics.push(`${s.scanCount} scans, ${s.filesIndexed || 0} files`);
    if (metrics.length === 0) metrics.push('Running');
    lines.push(`| ${agentId} | ${data.savedAt ? '✅ ' + data.savedAt.split('T')[1].slice(0, 5) : 'N/A'} | ${metrics.join('; ')} |`);
  }
  lines.push('');
  return lines.join('\n');
}

function writeReport(content, filename) {
  ensureReportsDir();
  const filePath = path.join(REPORTS_DIR, filename);
  fs.writeFileSync(filePath, content, 'utf8');
  logger.info('Report written', { file: filename, sizeBytes: content.length });
  return filePath;
}

async function runCycle() {
  if (isPaused(logger.agentId)) {
    logger.debug('Paused, skipping cycle');
    return;
  }

  if (isSynthesizing) {
    logger.debug('Already synthesizing, skipping');
    return;
  }

  isSynthesizing = true;
  try {
    state.cycles++;
    logger.info('Starting documentation synthesis cycle', { cycle: state.cycles });

    // Artifact 1: Intention-Driven Architecture
    const architectureDoc = await buildIntentionArchitecture();
    if (architectureDoc) {
      writeReport(architectureDoc, 'INTENTION-ARCHITECTURE.md');
    }

    // Artifact 2: Telemetry Snapshot
    const telemetryDoc = await buildTelemetryReport();
    if (telemetryDoc) {
      writeReport(telemetryDoc, `TELEMETRY-${new Date().toISOString().slice(0, 10)}.md`);
    }

    state.reportsGenerated += 2;
    state.lastReportAt = new Date().toISOString();
    checkpoint();
    logger.info('Synthesis complete', { reportsGenerated: state.reportsGenerated });
  } finally {
    isSynthesizing = false;
  }
}

function checkpoint() {
  saveCheckpoint(logger.agentId, state);
  logger.checkpoint(state);
}

// Initial run after 15s delay
setTimeout(() => {
  runCycle().catch(err => logger.error('Initial cycle error', { error: err.message }));
}, 15000);

// Periodic runs
const intervalId = setInterval(() => {
  runCycle().catch(err => logger.error('Cycle error', { error: err.message }));
}, SYNTHESIS_INTERVAL_MS);

// Watch for on-demand regeneration trigger
function watchTrigger() {
  const triggerFile = path.join(CONTROL_DIR, 'doc-synthesizer.regenerate');
  if (!fs.existsSync(triggerFile)) return;

  // Read the trigger timestamp
  const triggerTime = parseInt(fs.readFileSync(triggerFile, 'utf8').trim(), 10);
  const lastRun = state.lastReportAt ? new Date(state.lastReportAt).getTime() : 0;

  // Only regenerate if trigger is newer than last run
  if (triggerTime > lastRun && !isSynthesizing) {
    logger.info('On-demand regeneration triggered via control file');
    fs.unlinkSync(triggerFile);
    runCycle().catch(err => logger.error('Triggered cycle error', { error: err.message }));
  }
}

// Check trigger every 3 seconds
const triggerWatcher = setInterval(watchTrigger, 3000);

// Graceful shutdown
process.on('SIGINT', () => {
  logger.info('Shutting down');
  clearInterval(intervalId);
  clearInterval(triggerWatcher);
  checkpoint();
  process.exit(0);
});

process.on('SIGTERM', () => {
  logger.info('SIGTERM received');
  clearInterval(intervalId);
  clearInterval(triggerWatcher);
  checkpoint();
  process.exit(0);
});

logger.info('DocSynthesizer started', {
  intervalMs: SYNTHESIS_INTERVAL_MS,
  reportsDir: REPORTS_DIR,
});
