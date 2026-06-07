/**
 * Extractor Agent — Real Data Fetcher
 * Fetches actual JSON data from public APIs (GitHub, HN, DummyJSON, JSONPlaceholder).
 * Demonstrates: real HTTP calls, JSON parsing, content extraction, memory tracking.
 */
const { Logger } = require('../utils/logger');
const { saveCheckpoint, loadCheckpoint } = require('../utils/checkpoint');
const { isPaused } = require('../utils/control');
const { fetchJson } = require('../utils/search');

const FETCH_INTERVAL_MS = parseInt(process.env.FETCH_INTERVAL_MS || '10000', 10);
const MAX_RETRIES = 2;

const logger = new Logger('ExtractorAgent');
let isRunning = true;

let state = {
  pagesFetched: 0,
  pagesFailed: 0,
  totalBytes: 0,
  totalItems: 0,
  urlLog: [],
};

const restored = loadCheckpoint(logger.agentId);
if (restored) {
  state = { ...state, ...restored.state };
  logger.info('State restored', { pagesFetched: state.pagesFetched });
}

// Real API endpoints that return JSON
const ENDPOINTS = [
  'https://api.github.com/search/repositories?q=agent&sort=updated&per_page=3',
  'https://hn.algolia.com/api/v1/search?query=ai&tags=story&hitsPerPage=3',
  'https://dummyjson.com/products/category/smartphones?limit=3',
  'https://jsonplaceholder.typicode.com/posts?_limit=3',
  'https://api.github.com/search/repositories?q=webgpu&sort=updated&per_page=3',
  'https://hn.algolia.com/api/v1/search?query=llm&tags=story&hitsPerPage=3',
  'https://dummyjson.com/products/category=laptops?limit=3',
  'https://jsonplaceholder.typicode.com/users?_limit=3',
];

async function doFetch() {
  const url = ENDPOINTS[state.pagesFetched % ENDPOINTS.length];
  state.pagesFetched++;
  const pageId = `page-${Date.now()}`;

  logger.info('Fetching', { pageId, url });

  let data = null;
  let retries = 0;
  while (retries < MAX_RETRIES) {
    try {
      data = await fetchJson(url, 15000);
      break;
    } catch (err) {
      retries++;
      logger.warn('Fetch failed, retrying', { pageId, url, error: err.message, retry: retries });
      await new Promise(r => setTimeout(r, 3000 * retries));
    }
  }

  if (!data) {
    state.pagesFailed++;
    logger.error('Fetch exhausted retries', { pageId, url });
    return;
  }

  // Count items in response
  const items = data.items || data.hits || data.products || data || [];
  const itemCount = Array.isArray(items) ? items.length : 1;
  const jsonSize = JSON.stringify(data).length;
  state.totalBytes += jsonSize;
  state.totalItems += itemCount;
  state.urlLog.push({ pageId, url, ts: new Date().toISOString(), items: itemCount, bytes: jsonSize });

  // Extract a sample for logging
  const sample = Array.isArray(items) && items.length > 0
    ? (items[0].title || items[0].full_name || items[0].name || JSON.stringify(items[0]).slice(0, 100))
    : 'N/A';

  logger.info('Data extracted', {
    pageId,
    url,
    items: itemCount,
    bytes: jsonSize,
    totalItems: state.totalItems,
    totalBytes: state.totalBytes,
    sample,
  });
}

function checkpoint() {
  if (state.urlLog.length > 20) state.urlLog = state.urlLog.slice(-20);
  saveCheckpoint(logger.agentId, state);
  logger.checkpoint({ pagesFetched: state.pagesFetched, totalItems: state.totalItems, totalBytes: state.totalBytes });
}

function shutdown(signal) {
  logger.warn(`ExtractorAgent shutting down due to ${signal}`, { finalState: state });
  checkpoint();
  isRunning = false;
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

logger.info('ExtractorAgent started', { intervalMs: FETCH_INTERVAL_MS, endpointCount: ENDPOINTS.length });

(async function loop() {
  if (!isRunning) return;
  if (isPaused(logger.agentId)) {
    logger.info('Paused, skipping cycle');
    setTimeout(loop, FETCH_INTERVAL_MS);
    return;
  }
  try {
    await doFetch();
    if (state.pagesFetched % 4 === 0) {
      checkpoint();
      logger.heartbeat({ pagesFetched: state.pagesFetched, totalItems: state.totalItems, totalBytes: state.totalBytes });
    }
  } catch (e) {
    logger.error('Unexpected error in loop', { error: e.message });
  }
  setTimeout(loop, FETCH_INTERVAL_MS);
})();
