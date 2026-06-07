/**
 * Agent Gateway — HTTP API + WebSocket Control Plane + SSE Log Streaming
 *
 * Provides:
 * - REST API for querying agent state and controlling agents
 * - WebSocket /ws for real-time state updates (init + state broadcasts)
 * - WebSocket /chatws for chat with RAG
 * - SSE /logs/stream for event-driven log tailing
 * - HTML dashboard served at root path
 *
 * Architecture: Gateway is a read-only observer + control writer.
 * Agents remain decoupled; gateway reads checkpoints and writes
 * control files that agents poll.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { WebSocketServer } = require('ws');
const { Tail } = require('tail');
const { Logger } = require('../utils/logger');
const knowledgeDb = require('../utils/knowledge-db');
const { embed, chat, chatStream, buildRagPrompt } = require('../utils/openai-client');

const PORT = parseInt(process.env.GATEWAY_PORT || '3000', 10);
const CHECKPOINT_DIR = path.join(process.cwd(), '.checkpoints');
const CONTROL_DIR = path.join(process.cwd(), '.control');
const LOG_DIR = path.join(process.cwd(), 'logs');
const REPORTS_DIR = path.join(process.cwd(), 'docs', 'auto-reports');

const logger = new Logger('AgentGateway');

// Ensure control directory exists
if (!fs.existsSync(CONTROL_DIR)) fs.mkdirSync(CONTROL_DIR, { recursive: true });

// ── State Cache ──
let agentsState = {};
let connections = new Set();

function loadAgentState(agentId) {
  const file = path.join(CHECKPOINT_DIR, `${agentId}.json`);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch { return null; }
}

function loadAllAgentStates() {
  if (!fs.existsSync(CHECKPOINT_DIR)) return {};
  const states = {};
  for (const file of fs.readdirSync(CHECKPOINT_DIR)) {
    if (!file.endsWith('.json')) continue;
    const agentId = file.slice(0, -5);
    const data = loadAgentState(agentId);
    if (data) {
      states[agentId] = {
        agentId: data.agentId,
        savedAt: data.savedAt,
        state: data.state,
        paused: fs.existsSync(path.join(CONTROL_DIR, `${agentId}.pause`)),
      };
    }
  }
  return states;
}

function broadcast(type, payload) {
  const msg = JSON.stringify({ type, payload, ts: Date.now() });
  for (const ws of connections) {
    if (ws.readyState === 1) ws.send(msg);
  }
}

// ── Watch Checkpoint Directory ──
function startFileWatcher() {
  if (!fs.existsSync(CHECKPOINT_DIR)) return;
  fs.watch(CHECKPOINT_DIR, (eventType, filename) => {
    if (!filename || !filename.endsWith('.json')) return;
    const agentId = filename.slice(0, -5);
    const data = loadAgentState(agentId);
    if (data) {
      agentsState[agentId] = {
        agentId: data.agentId,
        savedAt: data.savedAt,
        state: data.state,
        paused: fs.existsSync(path.join(CONTROL_DIR, `${agentId}.pause`)),
      };
      broadcast('state', { agentId, ...agentsState[agentId] });
    }
  });
}

// ── Event-Driven Log Tailing ──
const logEmitter = new EventEmitter();
const LEVEL_MAP = { TRACE: 10, DEBUG: 20, INFO: 30, WARN: 40, ERROR: 50, FATAL: 60 };

function parseLevel(line) {
  try {
    const m = line.match(/"level":"?([^"",]+)"?/);
    return m ? (LEVEL_MAP[m[1].toUpperCase()] || 30) : 30;
  } catch { return 30; }
}

function parseAgentId(line) {
  try {
    const m = line.match(/"agentId":"([^"]+)"/);
    return m ? m[1] : 'unknown';
  } catch { return 'unknown'; }
}

function startLogTailing() {
  if (!fs.existsSync(LOG_DIR)) return;

  const logFiles = fs.readdirSync(LOG_DIR).filter(f => f.endsWith('.log'));
  logger.info('Starting log tailing', { files: logFiles });

  for (const file of logFiles) {
    const fp = path.join(LOG_DIR, file);
    try {
      const tail = new Tail(fp, { fromBeginning: false, follow: true });
      tail.on('line', (line) => {
        if (!line) return;
        logEmitter.emit('log', line);
      });
      tail.on('error', (err) => {
        logger.error('Tail error', { file, error: err.message });
      });
    } catch (err) {
      logger.error('Failed to tail log file', { file, error: err.message });
    }
  }
}

function tailFileLines(filePath, maxLines) {
  if (!fs.existsSync(filePath)) return [];
  const content = fs.readFileSync(filePath, 'utf8');
  return content.split('\n').filter(Boolean).slice(-maxLines);
}

function escapeHtml(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function renderMarkdownToHtml(md) {
  let html = escapeHtml(md);

  // Code blocks
  html = html.replace(/\`\`\`(\w+)?\n([\s\S]*?)\`\`\`/g, '<pre><code>$2</code></pre>');

  // Headers
  html = html.replace(/^#### (.*$)/gim, '<h4>$1</h4>');
  html = html.replace(/^### (.*$)/gim, '<h3>$1</h3>');
  html = html.replace(/^## (.*$)/gim, '<h2>$1</h2>');
  html = html.replace(/^# (.*$)/gim, '<h1>$1</h1>');

  // Bold & Italic
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*(.+?)\*/g, '<em>$1</em>');

  // Inline code (but not inside pre blocks)
  html = html.replace(/(?<!<\/code>)`([^`]+)`(?!\s*<\/code>)/g, '<code>$1</code>');

  // Blockquote
  html = html.replace(/^&gt; (.*$)/gim, '<blockquote>$1</blockquote>');

  // Horizontal rule
  html = html.replace(/^---+$/gim, '<hr>');

  // Links
  html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank">$1</a>');

  // Tables (simple pipe tables)
  const tableRegex = /((?:^\|.+\|$(?:\n?))+)/gm;
  html = html.replace(tableRegex, (match) => {
    const rows = match.trim().split('\n').filter(r => r.trim());
    if (rows.length < 2) return match;
    let tableHtml = '<table>';
    rows.forEach((row, i) => {
      const cells = row.split('|').filter(c => c.trim() !== '');
      if (i === 1 && cells.every(c => c.trim().replace(/[-|]/g, '') === '')) return;
      const tag = i === 0 ? 'th' : 'td';
      tableHtml += '<tr>' + cells.map(c => `<${tag}>${c.trim()}</${tag}>`).join('') + '</tr>';
    });
    tableHtml += '</table>';
    return tableHtml;
  });

  // Lists
  html = html.replace(/(?:^\* .+$\n?)+/gm, (match) => {
    const items = match.trim().split('\n').map(l => '<li>' + l.replace(/^\* /, '') + '</li>').join('');
    return '<ul>' + items + '</ul>';
  });

  // Paragraphs
  const lines = html.split('\n');
  let result = [];
  let inPara = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (inPara) { result.push('</p>'); inPara = false; }
      result.push('');
    } else if (trimmed.match(/^<(h[1-6]|pre|blockquote|ul|table|hr)/)) {
      if (inPara) { result.push('</p>'); inPara = false; }
      result.push(line);
    } else if (trimmed.match(/^<\/(h[1-6]|pre|blockquote|ul|table)/)) {
      if (inPara) { result.push('</p>'); inPara = false; }
      result.push(line);
    } else {
      if (!inPara) { result.push('<p>'); inPara = true; }
      result.push(line);
    }
  }
  if (inPara) result.push('</p>');
  html = result.join('\n');

  return html;
}

function sendRecentLogs(res, options = {}) {
  const { agentFilter, levelFilter, linesPerFile = 20 } = options;
  const minLevel = LEVEL_MAP[(levelFilter || 'TRACE').toUpperCase()] || 10;

  if (!fs.existsSync(LOG_DIR)) return;
  const logFiles = fs.readdirSync(LOG_DIR).filter(f => f.endsWith('.log'));
  const allLines = [];

  for (const file of logFiles) {
    const fp = path.join(LOG_DIR, file);
    const fileLines = tailFileLines(fp, linesPerFile);
    for (const line of fileLines) {
      const agentId = parseAgentId(line);
      const level = parseLevel(line);
      if (agentFilter && !agentId.includes(agentFilter)) continue;
      if (level < minLevel) continue;
      allLines.push(line);
    }
  }

  // Sort by timestamp if possible; fallback to original order
  allLines.sort((a, b) => {
    const ta = a.match(/"(?:ts|time)":"([^"]+)"/);
    const tb = b.match(/"(?:ts|time)":"([^"]+)"/);
    return (ta && tb) ? new Date(ta[1]) - new Date(tb[1]) : 0;
  });

  for (const line of allLines) {
    res.write(`data: ${line}\n\n`);
  }
}

// ── HTTP Router ──
const dashboardHtml = fs.readFileSync(path.join(__dirname, 'dashboard.html'), 'utf8');

function handleRequest(req, res) {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const pathname = url.pathname;
  const method = req.method;

  // CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  // Dashboard
  if (pathname === '/' && method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(dashboardHtml);
    return;
  }

  // SSE: Live Log Stream
  if (pathname === '/logs/stream' && method === 'GET') {
    const agentFilter = url.searchParams.get('agent') || '';
    const levelFilter = url.searchParams.get('level') || '';
    const lines = parseInt(url.searchParams.get('lines') || '50', 10);

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    // Send historical backlog
    sendRecentLogs(res, { agentFilter, levelFilter, linesPerFile: lines });

    // Subscribe to live events
    const minLevel = LEVEL_MAP[(levelFilter || 'TRACE').toUpperCase()] || 10;
    const onLog = (line) => {
      try {
        const agentId = parseAgentId(line);
        const level = parseLevel(line);
        if (agentFilter && !agentId.includes(agentFilter)) return;
        if (level < minLevel) return;
        res.write(`data: ${line}\n\n`);
      } catch (err) {
        // Ignore parse errors, send raw line as fallback
        res.write(`data: ${line}\n\n`);
      }
    };

    logEmitter.on('log', onLog);

    // Heartbeat to keep connection alive
    const heartbeat = setInterval(() => {
      res.write(':heartbeat\n\n');
    }, 15000);

    req.on('close', () => {
      clearInterval(heartbeat);
      logEmitter.off('log', onLog);
    });

    return;
  }

  // API: List all agents
  if (pathname === '/api/agents' && method === 'GET') {
    agentsState = loadAllAgentStates();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ agents: agentsState }));
    return;
  }

  // API: Agent state
  const stateMatch = pathname.match(/^\/api\/agents\/([^/]+)\/state$/);
  if (stateMatch && method === 'GET') {
    const agentId = decodeURIComponent(stateMatch[1]);
    const state = loadAgentState(agentId);
    res.writeHead(state ? 200 : 404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(state || { error: 'Not found' }));
    return;
  }

  // API: Agent logs
  const logsMatch = pathname.match(/^\/api\/agents\/([^/]+)\/logs$/);
  if (logsMatch && method === 'GET') {
    const agentId = decodeURIComponent(logsMatch[1]);
    const logFile = path.join(LOG_DIR, `${agentId}-out.log`);
    if (!fs.existsSync(logFile)) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Log file not found' }));
      return;
    }
    const lines = parseInt(url.searchParams.get('lines') || '50', 10);
    const content = fs.readFileSync(logFile, 'utf8');
    const allLines = content.split('\n').filter(Boolean);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ agentId, lines: allLines.slice(-lines) }));
    return;
  }

  // API: Pause agent
  const pauseMatch = pathname.match(/^\/api\/agents\/([^/]+)\/pause$/);
  if (pauseMatch && method === 'POST') {
    const agentId = decodeURIComponent(pauseMatch[1]);
    fs.writeFileSync(path.join(CONTROL_DIR, `${agentId}.pause`), '1');
    broadcast('control', { agentId, action: 'paused' });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ agentId, paused: true }));
    return;
  }

  // API: Resume agent
  const resumeMatch = pathname.match(/^\/api\/agents\/([^/]+)\/resume$/);
  if (resumeMatch && method === 'POST') {
    const agentId = decodeURIComponent(resumeMatch[1]);
    const pauseFile = path.join(CONTROL_DIR, `${agentId}.pause`);
    if (fs.existsSync(pauseFile)) fs.unlinkSync(pauseFile);
    broadcast('control', { agentId, action: 'resumed' });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ agentId, paused: false }));
    return;
  }

  // API: Knowledge stats
  if (pathname === '/api/knowledge/stats' && method === 'GET') {
    const stats = knowledgeDb.getStats();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(stats));
    return;
  }

  // API: Knowledge search
  if (pathname === '/api/knowledge/search' && method === 'GET') {
    const query = url.searchParams.get('q') || '';
    const limit = parseInt(url.searchParams.get('limit') || '10', 10);
    if (!query) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ query, results: [] }));
      return;
    }
    embed(query).then(vector => {
      const results = knowledgeDb.hybridSearch(query, vector, limit);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ query, results }));
    }).catch(err => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    });
    return;
  }

  // API: Chat (non-streaming)
  if (pathname === '/api/chat' && method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', async () => {
      try {
        const { message, sessionId = 'default' } = JSON.parse(body);
        if (!message) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Message required' }));
          return;
        }

        // Retrieve relevant chunks
        const vector = await embed(message);
        const chunks = knowledgeDb.hybridSearch(message, vector, 8);

        // Get conversation history
        const history = knowledgeDb.getRecentConversations(sessionId, 10)
          .map(c => ({ role: c.role, content: c.content }));

        // Build RAG prompt
        const messages = buildRagPrompt(message, chunks, history);
        const response = await chat(messages);

        if (response) {
          // Save to conversation history
          knowledgeDb.addConversation('user', message, sessionId);
          knowledgeDb.addConversation('assistant', response.content, sessionId);

          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            message: response.content,
            sources: chunks.map(c => ({ file: c.file_name || c.file_path, text: c.text.slice(0, 200) })),
            usage: response.usage,
          }));
        } else {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'AI service unavailable' }));
        }
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  // API: List reports
  if (pathname === '/api/reports' && method === 'GET') {
    const reports = [];
    if (fs.existsSync(REPORTS_DIR)) {
      for (const file of fs.readdirSync(REPORTS_DIR)) {
        if (!file.endsWith('.md')) continue;
        const stat = fs.statSync(path.join(REPORTS_DIR, file));
        reports.push({
          filename: file,
          size: stat.size,
          modifiedAt: stat.mtime.toISOString(),
        });
      }
    }
    reports.sort((a, b) => new Date(b.modifiedAt) - new Date(a.modifiedAt));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ reports }));
    return;
  }

  // API: Get report content
  const reportMatch = pathname.match(/^\/api\/reports\/(.+)$/);
  if (reportMatch && method === 'GET') {
    const filename = decodeURIComponent(reportMatch[1]);
    // Security: prevent path traversal
    const safeName = path.basename(filename);
    const filePath = path.join(REPORTS_DIR, safeName);
    if (!fs.existsSync(filePath) || !safeName.endsWith('.md')) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Report not found' }));
      return;
    }
    const content = fs.readFileSync(filePath, 'utf8');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ filename: safeName, content }));
    return;
  }

  // API: Trigger catalog regeneration
  if (pathname === '/api/reports/generate-catalog' && method === 'POST') {
    // Signal doc-synthesizer to regenerate by writing a trigger file
    const triggerFile = path.join(CONTROL_DIR, 'doc-synthesizer.regenerate');
    fs.writeFileSync(triggerFile, Date.now().toString());
    res.writeHead(202, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ accepted: true, message: 'Catalog regeneration triggered' }));
    return;
  }

  // Direct browser access to reports (HTML-rendered markdown)
  const directReportMatch = pathname.match(/^\/reports\/(.+)$/);
  if (directReportMatch && method === 'GET') {
    const filename = decodeURIComponent(directReportMatch[1]);
    const safeName = path.basename(filename);
    const filePath = path.join(REPORTS_DIR, safeName);
    if (!fs.existsSync(filePath) || !safeName.endsWith('.md')) {
      res.writeHead(404, { 'Content-Type': 'text/html' });
      res.end('<h1>Report not found</h1>');
      return;
    }
    const content = fs.readFileSync(filePath, 'utf8');
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${safeName}</title>
<style>
  * { box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    background: #0d1117; color: #c9d1d9;
    max-width: 900px; margin: 0 auto; padding: 40px 24px;
    line-height: 1.7; font-size: 15px;
  }
  h1, h2, h3, h4 { color: #e6edf3; margin-top: 1.8em; margin-bottom: 0.6em; }
  h1 { font-size: 1.8rem; border-bottom: 1px solid #30363d; padding-bottom: 12px; }
  h2 { font-size: 1.35rem; color: #58a6ff; }
  h3 { font-size: 1.1rem; color: #a371f7; }
  code {
    background: #21262d; padding: 2px 6px; border-radius: 4px;
    font-size: 0.85em; color: #f0883e; font-family: 'SF Mono', Monaco, monospace;
  }
  pre {
    background: #161b22; padding: 16px 20px; border-radius: 8px;
    overflow-x: auto; border: 1px solid #30363d;
    font-size: 0.85rem; line-height: 1.5;
  }
  pre code { background: none; padding: 0; color: #c9d1d9; }
  blockquote {
    border-left: 3px solid #1f6feb; margin: 1em 0; padding-left: 18px;
    color: #8b949e; font-style: italic;
  }
  table { border-collapse: collapse; width: 100%; margin: 1em 0; font-size: 0.9rem; }
  th, td { border: 1px solid #30363d; padding: 8px 12px; text-align: left; }
  th { background: #21262d; font-weight: 600; color: #e6edf3; }
  tr:nth-child(even) { background: #161b22; }
  ul, ol { margin: 0.8em 0; padding-left: 1.8em; }
  li { margin: 4px 0; }
  hr { border: none; border-top: 1px solid #30363d; margin: 2em 0; }
  a { color: #58a6ff; text-decoration: none; }
  a:hover { text-decoration: underline; }
  .meta { font-size: 0.8rem; color: #6e7681; margin-bottom: 24px; }
  .back { display: inline-block; margin-bottom: 20px; color: #8b949e; font-size: 0.85rem; }
  .back:hover { color: #58a6ff; }
</style>
</head>
<body>
<a class="back" href="/">← Back to Dashboard</a>
<div class="meta">📄 ${safeName} · ${new Date(fs.statSync(filePath).mtime).toLocaleString()} · ${content.length} bytes</div>
<article>${renderMarkdownToHtml(content)}</article>
</body>
</html>`;
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(html);
    return;
  }

  // 404
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not found' }));
}

// ── HTTP Server ──
const server = http.createServer(handleRequest);

// ── WebSocket Servers (manual upgrade handling) ──
const wss = new WebSocketServer({ noServer: true });
const chatWss = new WebSocketServer({ noServer: true });

server.on('upgrade', (request, socket, head) => {
  const pathname = request.url.split('?')[0];
  if (pathname === '/ws') {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  } else if (pathname === '/chatws') {
    chatWss.handleUpgrade(request, socket, head, (ws) => {
      chatWss.emit('connection', ws, request);
    });
  } else {
    socket.destroy();
  }
});

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const agentId = url.searchParams.get('agent');

  logger.info('WebSocket client connected', { agentId: agentId || 'all' });
  connections.add(ws);

  // Send current state snapshot
  agentsState = loadAllAgentStates();
  ws.send(JSON.stringify({ type: 'init', payload: agentsState, ts: Date.now() }));

  ws.on('close', () => {
    connections.delete(ws);
    logger.info('WebSocket client disconnected');
  });

  ws.on('error', (err) => {
    logger.error('WebSocket error', { error: err.message });
  });
});

// ── Chat WebSocket ──
chatWss.on('connection', (ws) => {
  logger.info('Chat WebSocket client connected');
  const sessionId = `session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  ws.on('message', async (rawData) => {
    try {
      const { message } = JSON.parse(rawData);
      if (!message) return;

      // Acknowledge receipt
      ws.send(JSON.stringify({ type: 'status', payload: 'thinking', ts: Date.now() }));

      // Retrieve relevant chunks
      const vector = await embed(message);
      const chunks = knowledgeDb.hybridSearch(message, vector, 8);

      // Get conversation history
      const history = knowledgeDb.getRecentConversations(sessionId, 10)
        .map(c => ({ role: c.role, content: c.content }));

      // Build RAG prompt and stream
      const messages = buildRagPrompt(message, chunks, history);

      // Save user message
      knowledgeDb.addConversation('user', message, sessionId);

      let fullResponse = '';
      ws.send(JSON.stringify({ type: 'start', payload: { sources: chunks.map(c => c.file_name || c.file_path) }, ts: Date.now() }));

      for await (const chunk of chatStream(messages)) {
        fullResponse += chunk;
        ws.send(JSON.stringify({ type: 'chunk', payload: chunk, ts: Date.now() }));
      }

      // Save assistant response
      knowledgeDb.addConversation('assistant', fullResponse, sessionId);
      ws.send(JSON.stringify({ type: 'done', payload: { sources: chunks.map(c => c.file_name || c.file_path) }, ts: Date.now() }));

    } catch (err) {
      logger.error('Chat WebSocket error', { error: err.message });
      ws.send(JSON.stringify({ type: 'error', payload: err.message, ts: Date.now() }));
    }
  });

  ws.on('close', () => {
    logger.info('Chat WebSocket client disconnected');
  });

  ws.on('error', (err) => {
    logger.error('Chat WebSocket error', { error: err.message });
  });
});

// ── Start ──
server.listen(PORT, () => {
  logger.info('AgentGateway started', { port: PORT, checkpointDir: CHECKPOINT_DIR });
  startFileWatcher();
  startLogTailing();
});

// Graceful shutdown
process.on('SIGINT', () => {
  logger.info('AgentGateway shutting down');
  server.close(() => process.exit(0));
});
