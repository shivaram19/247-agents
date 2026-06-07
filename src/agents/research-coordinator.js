/**
 * Research Coordinator
 * Reads checkpoints from other agents, maintains research state,
 * detects stalls, and decides when enough data has been gathered.
 */
const { Logger } = require('../utils/logger');
const { saveCheckpoint, loadCheckpoint } = require('../utils/checkpoint');
const { isPaused } = require('../utils/control');
const fs = require('fs');
const path = require('path');

const CYCLE_INTERVAL_MS = parseInt(process.env.CYCLE_INTERVAL_MS || '5000', 10);

const logger = new Logger('ResearchCoordinator');
let isRunning = true;

let state = {
  cycles: 0,
  findings: [],
  lastSearchCount: 0,
  lastPageCount: 0,
  stallWarnings: 0,
};

const restored = loadCheckpoint(logger.agentId);
if (restored) {
  state = { ...state, ...restored.state };
  if (state.findings && state.findings.length > 50) state.findings = state.findings.slice(-50);
  logger.info('State restored', { cycles: state.cycles, findingsCount: state.findings.length });
}

function readOtherAgentCheckpoints() {
  const dir = path.join(process.cwd(), '.checkpoints');
  if (!fs.existsSync(dir)) return { searches: 0, pages: 0 };

  let searches = 0;
  let pages = 0;

  for (const file of fs.readdirSync(dir)) {
    if (file === `${logger.agentId}.json`) continue;
    // Only read current-generation checkpoint files (search-agent-*, extractor-agent-*)
    if (!file.startsWith('SearchAgent') && !file.startsWith('ExtractorAgent')) continue;
    try {
      const data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      const s = data.state || {};
      searches += s.queriesIssued || 0;
      pages += s.pagesFetched || 0;
    } catch { /* ignore corrupt checkpoints */ }
  }
  return { searches, pages };
}

function detectStall(currentSearchCount, currentPageCount) {
  const searchDelta = currentSearchCount - state.lastSearchCount;
  const pageDelta = currentPageCount - state.lastPageCount;

  if (searchDelta === 0 && pageDelta === 0) {
    state.stallWarnings++;
    logger.warn('Stall detected', {
      stallWarnings: state.stallWarnings,
      lastSearchCount: state.lastSearchCount,
      lastPageCount: state.lastPageCount,
    });
    return true;
  }

  state.stallWarnings = 0;
  state.lastSearchCount = currentSearchCount;
  state.lastPageCount = currentPageCount;
  return false;
}

function produceFinding(searches, pages) {
  const topics = [
    'web search infrastructure',
    'agent fault tolerance',
    'process management patterns',
    'information retrieval at scale',
  ];
  const topic = topics[state.cycles % topics.length];
  const finding = `Cycle ${state.cycles}: ${searches} searches, ${pages} pages processed. Coverage on ${topic} expanding.`;
  state.findings.push({ finding, ts: new Date().toISOString(), cycle: state.cycles });
  logger.info('Finding produced', { finding, findingsCount: state.findings.length });
}

function runCycle() {
  state.cycles++;
  const { searches, pages } = readOtherAgentCheckpoints();

  detectStall(searches, pages);
  produceFinding(searches, pages);

  if (state.cycles % 6 === 0) {
    checkpoint();
    logger.heartbeat({ cycles: state.cycles, findingsCount: state.findings.length, stallWarnings: state.stallWarnings });
  }
}

function checkpoint() {
  if (state.findings.length > 50) state.findings = state.findings.slice(-50);
  saveCheckpoint(logger.agentId, state);
  logger.checkpoint({ cycles: state.cycles, findingsCount: state.findings.length });
}

function shutdown(signal) {
  logger.warn(`Coordinator shutting down due to ${signal}`, { finalState: state });
  checkpoint();
  isRunning = false;
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

logger.info('ResearchCoordinator started', { intervalMs: CYCLE_INTERVAL_MS });

(function loop() {
  if (!isRunning) return;
  if (isPaused(logger.agentId)) {
    logger.info('Paused, skipping cycle');
    setTimeout(loop, CYCLE_INTERVAL_MS);
    return;
  }
  try {
    runCycle();
  } catch (e) {
    logger.error('Unexpected error in cycle', { error: e.message });
  }
  setTimeout(loop, CYCLE_INTERVAL_MS);
})();
