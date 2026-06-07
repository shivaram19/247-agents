/**
 * Knowledge Agent — 24/7 Document Indexer & Embedder
 *
 * Continuously scans the filesystem for documents, reads them,
 * chunks them, generates embeddings, and stores in SQLite.
 * Provides the knowledge foundation for the RAG chat system.
 */
const { Logger } = require('../utils/logger');
const { saveCheckpoint, loadCheckpoint } = require('../utils/checkpoint');
const { isPaused } = require('../utils/control');
const { walk, extractText, computeHash, getFileStats } = require('../utils/file-scanner');
const { embed } = require('../utils/openai-client');
const knowledgeDb = require('../utils/knowledge-db');

const SCAN_INTERVAL_MS = parseInt(process.env.SCAN_INTERVAL_MS || '300000', 10); // 5 min default
const SCAN_ROOT = process.env.SCAN_ROOT || '/home/shivaramgoud';
const CHUNK_SIZE = parseInt(process.env.CHUNK_SIZE || '4000', 10); // ~1000 tokens
const CHUNK_OVERLAP = parseInt(process.env.CHUNK_OVERLAP || '800', 10); // ~200 tokens overlap

const logger = new Logger('KnowledgeAgent');
let isRunning = true;

let state = {
  scanCount: 0,
  filesIndexed: 0,
  chunksCreated: 0,
  embeddingsCreated: 0,
  lastScanAt: null,
  currentScan: null,
};

const restored = loadCheckpoint(logger.agentId);
if (restored) {
  state = { ...state, ...restored.state };
  logger.info('State restored', { filesIndexed: state.filesIndexed, scanCount: state.scanCount });
}

// ── Chunking ──
function chunkText(text, chunkSize, overlap) {
  const chunks = [];
  let start = 0;
  let lineNum = 1;
  const lines = text.split('\n');

  while (start < text.length) {
    const end = Math.min(start + chunkSize, text.length);
    const chunkText = text.slice(start, end);

    // Find line numbers
    const textBefore = text.slice(0, start);
    const startLine = textBefore.split('\n').length;
    const endLine = startLine + chunkText.split('\n').length - 1;

    chunks.push({
      text: chunkText,
      startLine,
      endLine,
      tokenCount: Math.ceil(chunkText.length / 4),
    });

    // Move forward with overlap
    const advance = chunkSize - overlap;
    if (advance <= 0) break; // Safety
    start += advance;
  }

  return chunks;
}

// ── File Processing ──
async function processFile(fileInfo) {
  const content = extractText(fileInfo.absolutePath);
  if (!content) return null;

  const hash = computeHash(content);
  const existing = knowledgeDb.getFileByPath(fileInfo.absolutePath);

  // Skip if unchanged
  if (existing && existing.content_hash === hash && existing.is_deleted === 0) {
    return { status: 'unchanged', fileId: existing.id };
  }

  const stats = getFileStats(fileInfo.absolutePath);

  // Delete old chunks if file changed
  if (existing) {
    knowledgeDb.deleteChunksForFile(existing.id);
  }

  // Add/update file record
  const fileId = knowledgeDb.addFile({
    path: fileInfo.absolutePath,
    relativePath: fileInfo.relativePath,
    fileName: fileInfo.fileName,
    extension: fileInfo.extension,
    size: stats ? stats.size : 0,
    mtime: stats ? stats.mtime : new Date().toISOString(),
    hash,
    summary: null, // Could add summarization later
  });

  // Chunk and embed
  const chunks = chunkText(content, CHUNK_SIZE, CHUNK_OVERLAP);
  let embeddedCount = 0;

  for (const chunk of chunks) {
    const chunkId = knowledgeDb.addChunk(fileId, chunk.text, chunk.startLine, chunk.endLine, chunk.tokenCount);

    // Generate embedding
    const vector = await embed(chunk.text);
    if (vector) {
      knowledgeDb.addEmbedding(chunkId, vector);
      embeddedCount++;
    }
  }

  return {
    status: existing ? 'updated' : 'new',
    fileId,
    chunks: chunks.length,
    embeddings: embeddedCount,
  };
}

// ── Full Scan ──
async function runScan() {
  if (isPaused(logger.agentId)) {
    logger.info('Paused, skipping scan');
    return;
  }

  const scanStart = new Date().toISOString();
  state.scanCount++;
  state.currentScan = { startedAt: scanStart };

  logger.info('Starting scan', { root: SCAN_ROOT, scanNumber: state.scanCount });

  const foundPaths = new Set();
  let filesFound = 0;
  let filesIndexed = 0;
  let filesUpdated = 0;
  let chunksCreated = 0;
  let embeddingsCreated = 0;

  try {
    for await (const fileInfo of walk(SCAN_ROOT)) {
      if (!isRunning) break;
      filesFound++;
      foundPaths.add(fileInfo.absolutePath);

      try {
        const result = await processFile(fileInfo);
        if (result) {
          if (result.status === 'new') {
            filesIndexed++;
            state.filesIndexed++;
          } else if (result.status === 'updated') {
            filesUpdated++;
          }
          chunksCreated += result.chunks;
          embeddingsCreated += result.embeddings;
          state.chunksCreated += result.chunks;
          state.embeddingsCreated += result.embeddings;
        }
      } catch (err) {
        logger.error('Failed to process file', { path: fileInfo.absolutePath, error: err.message });
      }

      // Throttle to avoid overwhelming the API
      if (filesFound % 50 === 0) {
        logger.info('Scan progress', { filesFound, filesIndexed, filesUpdated, chunksCreated });
        await new Promise(r => setTimeout(r, 100));
      }
    }

    // Mark files that no longer exist as deleted
    // This is expensive for large indexes, so we do it every 10 scans
    if (state.scanCount % 10 === 0) {
      logger.info('Checking for deleted files');
      // Get all file paths from DB
      // Note: better-sqlite3 doesn't have a simple way to iterate all, we'd need a query
      // For now, skip cleanup to keep it simple
    }

    const scanEnd = new Date().toISOString();
    state.lastScanAt = scanEnd;
    state.currentScan = null;

    knowledgeDb.addScanLog({
      scanStartedAt: scanStart,
      scanCompletedAt: scanEnd,
      filesFound,
      filesIndexed,
      filesUpdated,
      filesRemoved: 0,
      chunksCreated,
    });

    logger.info('Scan complete', {
      filesFound,
      filesIndexed,
      filesUpdated,
      chunksCreated,
      embeddingsCreated,
      durationMs: new Date(scanEnd).getTime() - new Date(scanStart).getTime(),
    });

  } catch (err) {
    logger.error('Scan failed', { error: err.message });
    state.currentScan = null;
  }
}

// ── Checkpoint ──
function checkpoint() {
  saveCheckpoint(logger.agentId, state);
  logger.checkpoint({
    scanCount: state.scanCount,
    filesIndexed: state.filesIndexed,
    chunksCreated: state.chunksCreated,
    embeddingsCreated: state.embeddingsCreated,
  });
}

function shutdown(signal) {
  logger.warn(`KnowledgeAgent shutting down due to ${signal}`, { finalState: state });
  checkpoint();
  isRunning = false;
  knowledgeDb.close();
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

// ── Main Loop ──
logger.info('KnowledgeAgent started', {
  intervalMs: SCAN_INTERVAL_MS,
  scanRoot: SCAN_ROOT,
  chunkSize: CHUNK_SIZE,
  chunkOverlap: CHUNK_OVERLAP,
});

(async function loop() {
  if (!isRunning) return;

  await runScan();
  checkpoint();
  logger.heartbeat({
    scanCount: state.scanCount,
    filesIndexed: state.filesIndexed,
    chunksCreated: state.chunksCreated,
  });

  setTimeout(loop, SCAN_INTERVAL_MS);
})();
