/**
 * Search Agent — Real Web Search Worker
 * Queries GitHub, Hacker News, and DummyJSON APIs.
 * Demonstrates: real API calls, retry logic, rate-limit handling, checkpointing.
 */
const { Logger } = require('../utils/logger');
const { saveCheckpoint, loadCheckpoint } = require('../utils/checkpoint');
const { isPaused } = require('../utils/control');
const { searchGitHubRepos, searchHackerNews, searchDummyJson } = require('../utils/search');

const QUERY_INTERVAL_MS = parseInt(process.env.QUERY_INTERVAL_MS || '8000', 10);
const MAX_RETRIES = 3;

const logger = new Logger('SearchAgent');
let isRunning = true;

let state = {
  queriesIssued: 0,
  resultsReceived: 0,
  errors: 0,
  lastQuery: null,
  resultLog: [],
};

const restored = loadCheckpoint(logger.agentId);
if (restored) {
  state = { ...state, ...restored.state };
  logger.info('State restored', { queriesIssued: state.queriesIssued });
}

const QUERIES = [
  'machine learning',
  'distributed systems',
  'webgpu inference',
  'agent orchestration',
  'fault tolerance',
  'model context protocol',
  'reinforcement learning',
  'browser ai',
];

const SOURCES = [
  { name: 'github', fn: searchGitHubRepos },
  { name: 'hackernews', fn: searchHackerNews },
  { name: 'dummyjson', fn: searchDummyJson },
];

async function doSearch() {
  const query = QUERIES[state.queriesIssued % QUERIES.length];
  const source = SOURCES[state.queriesIssued % SOURCES.length];
  state.queriesIssued++;
  const queryId = `q-${Date.now()}`;

  logger.info('Searching', { queryId, query, source: source.name, attempt: 1 });

  let results = [];
  let retries = 0;
  while (retries < MAX_RETRIES) {
    try {
      results = await source.fn(query);
      break;
    } catch (err) {
      retries++;
      logger.warn('Search failed, retrying', { queryId, error: err.message, retry: retries });
      await new Promise(r => setTimeout(r, 2000 * retries));
    }
  }

  if (results.length === 0) {
    state.errors++;
    logger.error('Search exhausted retries', { queryId, query, source: source.name });
    return;
  }

  state.resultsReceived += results.length;
  state.resultLog.push({ queryId, query, source: source.name, ts: new Date().toISOString(), results: results.length });
  state.lastQuery = query;

  logger.info('Search complete', {
    queryId,
    query,
    source: source.name,
    resultCount: results.length,
    queriesIssued: state.queriesIssued,
    sampleTitle: results[0]?.title,
  });
}

function checkpoint() {
  if (state.resultLog.length > 20) state.resultLog = state.resultLog.slice(-20);
  saveCheckpoint(logger.agentId, state);
  logger.checkpoint({ queriesIssued: state.queriesIssued, resultsReceived: state.resultsReceived });
}

function shutdown(signal) {
  logger.warn(`SearchAgent shutting down due to ${signal}`, { finalState: state });
  checkpoint();
  isRunning = false;
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

logger.info('SearchAgent started', { intervalMs: QUERY_INTERVAL_MS, sources: SOURCES.map(s => s.name) });

(async function loop() {
  if (!isRunning) return;
  if (isPaused(logger.agentId)) {
    logger.info('Paused, skipping cycle');
    setTimeout(loop, QUERY_INTERVAL_MS);
    return;
  }
  try {
    await doSearch();
    if (state.queriesIssued % 5 === 0) {
      checkpoint();
      logger.heartbeat({ queriesIssued: state.queriesIssued, resultsReceived: state.resultsReceived });
    }
  } catch (e) {
    logger.error('Unexpected error in loop', { error: e.message });
  }
  setTimeout(loop, QUERY_INTERVAL_MS);
})();
