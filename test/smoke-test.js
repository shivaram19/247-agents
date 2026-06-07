/**
 * Smoke Test — Verifies all modules load without crashing
 *
 * This is a fast sanity check (runs in < 1s) that ensures:
 * 1. All utility modules export valid functions
 * 2. All agent modules load without immediate errors
 * 3. The ecosystem config is valid
 *
 * Note: This does NOT start agents or make API calls. It only checks
 * that require() succeeds and exports are as expected.
 */

const assert = require('assert');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ ${name}: ${err.message}`);
  }
}

// ── Utilities ──
console.log('\n🔧 Utilities');

test('logger exports Logger class', () => {
  const { Logger } = require('../src/utils/logger');
  assert(typeof Logger === 'function');
  const l = new Logger('Test');
  assert(typeof l.info === 'function');
  assert(typeof l.error === 'function');
});

test('checkpoint exports saveCheckpoint and loadCheckpoint', () => {
  const { saveCheckpoint, loadCheckpoint } = require('../src/utils/checkpoint');
  assert(typeof saveCheckpoint === 'function');
  assert(typeof loadCheckpoint === 'function');
});

test('control exports isPaused', () => {
  const { isPaused } = require('../src/utils/control');
  assert(typeof isPaused === 'function');
});

test('openai-client exports embed, chat, chatStream, buildRagPrompt', () => {
  const { embed, chat, chatStream, buildRagPrompt } = require('../src/utils/openai-client');
  assert(typeof embed === 'function');
  assert(typeof chat === 'function');
  assert(typeof chatStream === 'function');
  assert(typeof buildRagPrompt === 'function');
});

test('content-compressor exports compress and detectContentType', () => {
  const { compress, detectContentType, ContentType } = require('../src/utils/content-compressor');
  assert(typeof compress === 'function');
  assert(typeof detectContentType === 'function');
  assert(typeof ContentType === 'object');
});

test('knowledge-db exports getStats, hybridSearch, addConversation', () => {
  const db = require('../src/utils/knowledge-db');
  assert(typeof db.getStats === 'function');
  assert(typeof db.hybridSearch === 'function');
  assert(typeof db.addConversation === 'function');
});

test('file-scanner exports walk and extractText', () => {
  const { walk, walkSync, extractText } = require('../src/utils/file-scanner');
  assert(typeof walk === 'function');
  assert(typeof walkSync === 'function');
  assert(typeof extractText === 'function');
});

test('search exports search functions', () => {
  const search = require('../src/utils/search');
  assert(typeof search === 'object');
});

// ── Agents (syntax only — verified in CI via node --check) ──
console.log('\n🤖 Agents');

test('all agent files exist and are non-empty', () => {
  const fs = require('fs');
  const agents = [
    'src/agents/search-agent.js',
    'src/agents/extractor-agent.js',
    'src/agents/research-coordinator.js',
    'src/agents/knowledge-agent.js',
    'src/agents/doc-synthesizer.js',
  ];
  for (const f of agents) {
    const stat = fs.statSync(f);
    assert(stat.size > 100, `${f} is suspiciously small (${stat.size} bytes)`);
  }
});

// ── Ecosystem Config ──
console.log('\n⚙️  Ecosystem Config');

test('ecosystem.config.js exports apps array', () => {
  const config = require('../ecosystem.config.js');
  assert(Array.isArray(config.apps));
  assert(config.apps.length === 6, `Expected 6 apps, got ${config.apps.length}`);
  assert(config.apps.every(a => a.name && a.script), 'Each app needs name and script');
});

test('all agent scripts exist', () => {
  const fs = require('fs');
  const path = require('path');
  const config = require('../ecosystem.config.js');
  for (const app of config.apps) {
    const scriptPath = path.join(process.cwd(), app.script);
    assert(fs.existsSync(scriptPath), `Missing script: ${app.script}`);
  }
});

// ── Summary ──
console.log('\n═══════════════════════════════════════════════════════════════');
console.log(`  Results: ${passed} passed, ${failed} failed`);
console.log('═══════════════════════════════════════════════════════════════\n');

process.exit(failed > 0 ? 1 : 0);
