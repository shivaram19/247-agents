/**
 * Agent Control Signals
 *
 * Simple filesystem-based control mechanism.
 * Gateway writes `.control/{agentId}.pause` → agent polls → skips work.
 * Gateway deletes file → agent resumes.
 *
 * This is intentionally simple (no IPC, no sockets) to keep agents
 * decoupled from the gateway. Agents remain self-contained.
 */
const fs = require('fs');
const path = require('path');

const CONTROL_DIR = path.join(process.cwd(), '.control');

function ensureDir() {
  if (!fs.existsSync(CONTROL_DIR)) {
    fs.mkdirSync(CONTROL_DIR, { recursive: true });
  }
}

function pauseFile(agentId) {
  return path.join(CONTROL_DIR, `${agentId}.pause`);
}

function isPaused(agentId) {
  ensureDir();
  return fs.existsSync(pauseFile(agentId));
}

function setPaused(agentId, paused) {
  ensureDir();
  const file = pauseFile(agentId);
  if (paused) {
    fs.writeFileSync(file, '1');
  } else if (fs.existsSync(file)) {
    fs.unlinkSync(file);
  }
}

module.exports = { isPaused, setPaused, CONTROL_DIR };
