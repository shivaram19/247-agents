/**
 * Full Test Suite Orchestrator
 *
 * Runs the complete validation pipeline in the correct order:
 * 1. Fresh PM2 start (no accumulated restart counts)
 * 2. Uptime test (baseline stability)
 * 3. Recovery test (state restoration after SIGTERM/SIGKILL)
 * 4. Chaos test (resilience under random faults)
 *
 * Inspired by NIST AI RMF extended operation testing [^28].
 */
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const STARTUP_STABILIZE_MS = 5000;
const TEST_GAP_MS = 2000;

function log(phase, status, detail = {}) {
  console.log(JSON.stringify({
    ts: new Date().toISOString(),
    phase,
    status,
    ...detail,
  }));
}

function run(cmd, opts = {}) {
  return execSync(cmd, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...opts });
}

function runTestScript(scriptPath, env = {}) {
  const envStr = Object.entries(env).map(([k, v]) => `${k}=${v}`).join(' ');
  const cmd = `${envStr} node ${scriptPath}`;
  try {
    const stdout = run(cmd, { timeout: 90000 });
    return { passed: true, stdout };
  } catch (e) {
    return { passed: false, stdout: e.stdout || '', stderr: e.stderr || '', code: e.status };
  }
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function main() {
  const startTime = Date.now();
  const results = [];

  log('SETUP', 'start', { action: 'delete_all_pm2_processes' });
  try {
    run('npx pm2 delete all', { timeout: 10000 });
  } catch {
    // ignore if nothing to delete
  }
  await sleep(1000);

  log('SETUP', 'start', { action: 'start_ecosystem_fresh' });
  run('npx pm2 start ecosystem.config.js', { timeout: 10000 });
  await sleep(STARTUP_STABILIZE_MS);

  // ── Phase 1: Uptime Test ──
  log('UPTIME', 'start');
  const uptime = runTestScript('test/uptime-test.js');
  results.push({ phase: 'uptime', ...uptime });
  log('UPTIME', uptime.passed ? 'pass' : 'fail', {
    passed: uptime.passed,
    snippet: uptime.stdout.split('\n').filter(Boolean).pop() || '',
  });
  await sleep(TEST_GAP_MS);

  // ── Phase 2: Recovery Test ──
  log('RECOVERY', 'start');
  const recovery = runTestScript('test/recovery-test.js');
  results.push({ phase: 'recovery', ...recovery });
  log('RECOVERY', recovery.passed ? 'pass' : 'fail', {
    passed: recovery.passed,
    snippet: recovery.stdout.split('\n').filter(Boolean).pop() || '',
  });
  await sleep(TEST_GAP_MS);

  // ── Phase 3: Chaos Test ──
  log('CHAOS', 'start');
  const chaos = runTestScript('test/chaos-test.js', {
    FAULT_COUNT: 3,
    FAULT_INTERVAL_MS: 2000,
  });
  results.push({ phase: 'chaos', ...chaos });
  log('CHAOS', chaos.passed ? 'pass' : 'fail', {
    passed: chaos.passed,
    snippet: chaos.stdout.split('\n').filter(Boolean).pop() || '',
  });

  // ── Aggregate Report ──
  const allPassed = results.every(r => r.passed);
  const report = {
    ts: new Date().toISOString(),
    durationMs: Date.now() - startTime,
    overall: allPassed ? 'PASS' : 'FAIL',
    phases: results.map(r => ({
      phase: r.phase,
      passed: r.passed,
      code: r.code ?? 0,
    })),
  };

  const reportFile = path.join(process.cwd(), `full-suite-report-${Date.now()}.json`);
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));

  log('SUITE', allPassed ? 'complete_pass' : 'complete_fail', {
    reportFile,
    durationMs: report.durationMs,
    phases: report.phases,
  });

  process.exit(allPassed ? 0 : 1);
}

main().catch(e => {
  log('SUITE', 'error', { error: e.message });
  process.exit(1);
});
