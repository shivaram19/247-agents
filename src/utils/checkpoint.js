/**
 * Checkpoint Store
 * Simple filesystem-based state persistence for agents.
 * Follows the Anthropic pattern: session state lives outside the process.
 */
const fs = require('fs');
const path = require('path');

const CHECKPOINT_DIR = path.join(process.cwd(), '.checkpoints');

function ensureDir() {
  if (!fs.existsSync(CHECKPOINT_DIR)) {
    fs.mkdirSync(CHECKPOINT_DIR, { recursive: true });
  }
}

function checkpointFile(agentId) {
  return path.join(CHECKPOINT_DIR, `${agentId}.json`);
}

function saveCheckpoint(agentId, state) {
  ensureDir();
  const file = checkpointFile(agentId);
  const payload = {
    agentId,
    savedAt: new Date().toISOString(),
    state,
  };
  fs.writeFileSync(file, JSON.stringify(payload, null, 2));
  return payload;
}

function loadCheckpoint(agentId) {
  const file = checkpointFile(agentId);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function clearCheckpoint(agentId) {
  const file = checkpointFile(agentId);
  if (fs.existsSync(file)) fs.unlinkSync(file);
}

module.exports = { saveCheckpoint, loadCheckpoint, clearCheckpoint };
