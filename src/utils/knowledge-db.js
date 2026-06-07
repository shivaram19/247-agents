/**
 * Knowledge Database — SQLite with FTS5 + Embeddings
 *
 * Stores file metadata, text chunks, embeddings, and conversations.
 * Uses better-sqlite3 for synchronous, fast operations.
 */
const Database = require('better-sqlite3');
const path = require('path');

const DB_PATH = path.join(process.cwd(), '.knowledge', 'knowledge.db');

// Ensure directory exists
const fs = require('fs');
const dir = path.dirname(DB_PATH);
if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// ── Schema ──
db.exec(`
  CREATE TABLE IF NOT EXISTS files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    path TEXT UNIQUE NOT NULL,
    relative_path TEXT,
    file_name TEXT,
    extension TEXT,
    size_bytes INTEGER,
    modified_at TEXT,
    content_hash TEXT,
    summary TEXT,
    indexed_at TEXT DEFAULT (datetime('now')),
    is_deleted INTEGER DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS chunks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file_id INTEGER NOT NULL,
    text TEXT NOT NULL,
    start_line INTEGER,
    end_line INTEGER,
    token_count INTEGER,
    FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS embeddings (
    chunk_id INTEGER PRIMARY KEY,
    vector BLOB NOT NULL,
    FOREIGN KEY (chunk_id) REFERENCES chunks(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS conversations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    ts TEXT DEFAULT (datetime('now')),
    session_id TEXT
  );

  CREATE TABLE IF NOT EXISTS scan_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scan_started_at TEXT,
    scan_completed_at TEXT,
    files_found INTEGER DEFAULT 0,
    files_indexed INTEGER DEFAULT 0,
    files_updated INTEGER DEFAULT 0,
    files_removed INTEGER DEFAULT 0,
    chunks_created INTEGER DEFAULT 0
  );

  CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
    text,
    content='chunks',
    content_rowid='id'
  );

  CREATE INDEX IF NOT EXISTS idx_files_path ON files(path);
  CREATE INDEX IF NOT EXISTS idx_files_hash ON files(content_hash);
  CREATE INDEX IF NOT EXISTS idx_files_deleted ON files(is_deleted);
  CREATE INDEX IF NOT EXISTS idx_chunks_file ON chunks(file_id);
  CREATE INDEX IF NOT EXISTS idx_conversations_session ON conversations(session_id);
`);

// ── Prepared Statements ──
const stmts = {
  insertFile: db.prepare(`
    INSERT INTO files (path, relative_path, file_name, extension, size_bytes, modified_at, content_hash, summary)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(path) DO UPDATE SET
      size_bytes = excluded.size_bytes,
      modified_at = excluded.modified_at,
      content_hash = excluded.content_hash,
      summary = excluded.summary,
      indexed_at = datetime('now'),
      is_deleted = 0
    RETURNING id
  `),

  getFileByPath: db.prepare('SELECT id, content_hash, is_deleted FROM files WHERE path = ?'),
  getFileById: db.prepare('SELECT * FROM files WHERE id = ?'),
  markDeleted: db.prepare('UPDATE files SET is_deleted = 1 WHERE path = ?'),
  cleanupDeleted: db.prepare('DELETE FROM files WHERE is_deleted = 1'),

  insertChunk: db.prepare(`
    INSERT INTO chunks (file_id, text, start_line, end_line, token_count)
    VALUES (?, ?, ?, ?, ?)
    RETURNING id
  `),

  insertEmbedding: db.prepare(`
    INSERT INTO embeddings (chunk_id, vector)
    VALUES (?, ?)
    ON CONFLICT(chunk_id) DO UPDATE SET vector = excluded.vector
  `),

  deleteChunksByFile: db.prepare('DELETE FROM chunks WHERE file_id = ?'),

  searchKeyword: db.prepare(`
    SELECT c.id, c.file_id, c.text, c.start_line, c.end_line,
           f.path as file_path, f.file_name, f.relative_path,
           rank
    FROM chunks_fts fts
    JOIN chunks c ON fts.rowid = c.id
    JOIN files f ON c.file_id = f.id
    WHERE chunks_fts MATCH ? AND f.is_deleted = 0
    ORDER BY rank
    LIMIT ?
  `),

  getAllEmbeddings: db.prepare(`
    SELECT e.chunk_id, e.vector, c.text, c.start_line, c.end_line,
           f.path as file_path, f.file_name
    FROM embeddings e
    JOIN chunks c ON e.chunk_id = c.id
    JOIN files f ON c.file_id = f.id
    WHERE f.is_deleted = 0
  `),

  getStats: db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM files WHERE is_deleted = 0) as file_count,
      (SELECT COUNT(*) FROM chunks) as chunk_count,
      (SELECT COUNT(*) FROM embeddings) as embedding_count,
      (SELECT COUNT(*) FROM conversations) as conversation_count,
      (SELECT MAX(indexed_at) FROM files WHERE is_deleted = 0) as last_indexed
  `),

  insertConversation: db.prepare(`
    INSERT INTO conversations (role, content, session_id)
    VALUES (?, ?, ?)
  `),

  getConversations: db.prepare(`
    SELECT role, content, ts FROM conversations
    WHERE session_id = ?
    ORDER BY ts
    LIMIT 100
  `),

  getRecentConversations: db.prepare(`
    SELECT role, content, ts FROM conversations
    WHERE session_id = ?
    ORDER BY ts DESC
    LIMIT ?
  `),

  insertScanLog: db.prepare(`
    INSERT INTO scan_log (scan_started_at, scan_completed_at, files_found, files_indexed, files_updated, files_removed, chunks_created)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `),

  getRecentScanLogs: db.prepare(`
    SELECT * FROM scan_log ORDER BY id DESC LIMIT 5
  `),
};

// ── API ──

function addFile(fileInfo) {
  const result = stmts.insertFile.get(
    fileInfo.path,
    fileInfo.relativePath,
    fileInfo.fileName,
    fileInfo.extension,
    fileInfo.size,
    fileInfo.mtime,
    fileInfo.hash,
    fileInfo.summary || null
  );
  return result.id;
}

function getFileByPath(filePath) {
  return stmts.getFileByPath.get(filePath);
}

function markFileDeleted(filePath) {
  stmts.markDeleted.run(filePath);
}

function cleanupDeletedFiles() {
  stmts.cleanupDeleted.run();
}

function addChunk(fileId, text, startLine, endLine, tokenCount) {
  const result = stmts.insertChunk.get(fileId, text, startLine, endLine, tokenCount);
  const chunkId = result.id;
  // Update FTS index
  db.prepare('INSERT INTO chunks_fts(rowid, text) VALUES (?, ?)').run(chunkId, text);
  return chunkId;
}

function addEmbedding(chunkId, vector) {
  const buffer = Buffer.from(new Float32Array(vector).buffer);
  stmts.insertEmbedding.run(chunkId, buffer);
}

function deleteChunksForFile(fileId) {
  // Also need to delete from FTS
  const chunks = db.prepare('SELECT id FROM chunks WHERE file_id = ?').all(fileId);
  for (const c of chunks) {
    db.prepare('DELETE FROM chunks_fts WHERE rowid = ?').run(c.id);
  }
  stmts.deleteChunksByFile.run(fileId);
}

function escapeFts5(query) {
  // Escape/sanitize FTS5 query string
  // Remove characters that cause syntax errors: " * ( ) ? . , ; : ! AND OR NOT NEAR
  return query
    .replace(/"/g, '""')
    .replace(/[*()?.,;:!]/g, ' ')
    .replace(/\b(AND|OR|NOT|NEAR)\b/gi, m => m.toLowerCase())
    .trim() || '*';
}

function searchKeyword(query, limit = 10) {
  return stmts.searchKeyword.all(escapeFts5(query), limit);
}

function getAllEmbeddings() {
  const rows = stmts.getAllEmbeddings.all();
  return rows.map(r => ({
    chunk_id: r.chunk_id,
    vector: Array.from(new Float32Array(r.vector.buffer, r.vector.byteOffset, r.vector.byteLength / 4)),
    text: r.text,
    start_line: r.start_line,
    end_line: r.end_line,
    file_path: r.file_path,
    file_name: r.file_name,
  }));
}

function cosineSimilarity(a, b) {
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function searchSemantic(queryVector, limit = 10) {
  const allEmbeddings = getAllEmbeddings();
  const scored = allEmbeddings.map(e => ({
    ...e,
    score: cosineSimilarity(queryVector, e.vector),
  }));
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

function hybridSearch(query, queryVector, limit = 10) {
  const keywordResults = searchKeyword(query, limit * 2);
  const semanticResults = queryVector ? searchSemantic(queryVector, limit * 2) : [];

  // Merge and deduplicate, boost scores
  const seen = new Set();
  const merged = [];

  for (const r of keywordResults) {
    if (!seen.has(r.id)) {
      seen.add(r.id);
      merged.push({ ...r, score: 1.0 });
    }
  }

  for (const r of semanticResults) {
    if (!seen.has(r.chunk_id)) {
      seen.add(r.chunk_id);
      merged.push({
        id: r.chunk_id,
        file_id: null,
        text: r.text,
        start_line: r.start_line,
        end_line: r.end_line,
        file_path: r.file_path,
        file_name: r.file_name,
        relative_path: null,
        score: r.score,
      });
    } else {
      // Boost existing item
      const existing = merged.find(m => m.id === r.chunk_id);
      if (existing) existing.score += r.score;
    }
  }

  merged.sort((a, b) => b.score - a.score);
  return merged.slice(0, limit);
}

function getStats() {
  return stmts.getStats.get();
}

function addConversation(role, content, sessionId = 'default') {
  stmts.insertConversation.run(role, content, sessionId);
}

function getConversations(sessionId = 'default') {
  return stmts.getConversations.all(sessionId);
}

function getRecentConversations(sessionId = 'default', limit = 20) {
  return stmts.getRecentConversations.all(sessionId, limit).reverse();
}

function addScanLog(stats) {
  stmts.insertScanLog.run(
    stats.scanStartedAt,
    stats.scanCompletedAt,
    stats.filesFound,
    stats.filesIndexed,
    stats.filesUpdated,
    stats.filesRemoved,
    stats.chunksCreated
  );
}

function getRecentScanLogs() {
  return stmts.getRecentScanLogs.all();
}

function close() {
  db.close();
}

module.exports = {
  addFile,
  getFileByPath,
  markFileDeleted,
  cleanupDeletedFiles,
  addChunk,
  addEmbedding,
  deleteChunksForFile,
  searchKeyword,
  searchSemantic,
  hybridSearch,
  getStats,
  addConversation,
  getConversations,
  getRecentConversations,
  addScanLog,
  getRecentScanLogs,
  close,
};
