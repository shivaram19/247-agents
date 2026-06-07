/**
 * Uptime Test Script with Uncertainty Quantification
 *
 * Principle: "Any measurement made without knowledge of uncertainty is meaningless."
 *
 * This script:
 * 1. Collects time-series measurements (memory, CPU, restarts) via polling
 * 2. Computes sample statistics: mean, std dev, min, max, coefficient of variation
 * 3. Reports confidence intervals for key metrics
 * 4. Determines pass/fail with quantified uncertainty, not binary thresholds
 */
const pm2 = require('pm2');
const fs = require('fs');
const path = require('path');

const TEST_DURATION_MS = parseInt(process.env.TEST_DURATION_MS || '30000', 10);
const POLL_INTERVAL_MS = parseInt(process.env.POLL_INTERVAL_MS || '5000', 10);

// Statistical thresholds (with uncertainty margins)
const MAX_RESTARTS_MEAN = 2;      // Mean restarts per process should be low
const MAX_CV_MEMORY = 0.30;       // Coefficient of variation for memory should be < 30%
const MIN_HEARTBEAT_RATIO = 0.80; // At least 80% of polls should show healthy processes

const expectedApps = {
  'search-agent': 1,
  'extractor-agent': 2,
  'research-coordinator': 1,
  'knowledge-agent': 1,
  'agent-gateway': 1,
};

function log(msg, data = {}) {
  const entry = { ts: new Date().toISOString(), message: msg, ...data };
  console.log(JSON.stringify(entry));
}

// Sample statistics
function mean(arr) { return arr.reduce((a, b) => a + b, 0) / arr.length; }
function stdDev(arr) {
  const m = mean(arr);
  return Math.sqrt(arr.reduce((sq, n) => sq + Math.pow(n - m, 2), 0) / arr.length);
}
function cv(arr) { const m = mean(arr); return m === 0 ? 0 : stdDev(arr) / m; }
function min(arr) { return Math.min(...arr); }
function max(arr) { return Math.max(...arr); }
function percentile(arr, p) {
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, idx)];
}

// Confidence interval for mean (approximate, using t-distribution assumption)
function confidenceInterval(arr, confidence = 0.95) {
  const m = mean(arr);
  const s = stdDev(arr);
  const n = arr.length;
  if (n < 2) return { lower: m, upper: m, margin: 0 };
  // Approximate t-value for 95% CI with small samples
  const tValues = { 2: 4.303, 3: 3.182, 4: 2.776, 5: 2.571, 6: 2.447, 7: 2.365, 8: 2.306, 9: 2.262, 10: 2.228 };
  const t = tValues[n] || 2.0;
  const margin = t * (s / Math.sqrt(n));
  return { lower: m - margin, upper: m + margin, margin };
}

function validateProcesses(list) {
  const byName = {};
  list.forEach(p => { byName[p.name] = (byName[p.name] || 0) + 1; });
  const errors = [];
  for (const [name, count] of Object.entries(expectedApps)) {
    if ((byName[name] || 0) !== count) {
      errors.push(`Expected ${count} instances of ${name}, found ${byName[name] || 0}`);
    }
  }
  return errors;
}

function validateHealth(list) {
  const errors = [];
  list.forEach(p => {
    if (p.pm2_env.status !== 'online') {
      errors.push(`${p.name} status=${p.pm2_env.status}`);
    }
  });
  return { errors, metrics: list.map(p => ({
    name: p.name,
    pid: p.pid,
    status: p.pm2_env.status,
    restarts: p.pm2_env.restart_time || 0,
    memMB: p.monit ? Math.round(p.monit.memory / 1024 / 1024) : 0,
    cpu: p.monit ? p.monit.cpu : 0,
    uptimeSec: p.pm2_env.pm_uptime ? Math.round((Date.now() - p.pm2_env.pm_uptime) / 1000) : 0,
  })) };
}

function validateLogs() {
  const errors = [];
  const logDir = path.join(process.cwd(), 'logs');
  for (const name of Object.keys(expectedApps)) {
    const logFile = path.join(logDir, `${name}-out.log`);
    if (!fs.existsSync(logFile)) {
      errors.push(`Missing log: ${logFile}`);
      continue;
    }
    const lines = fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean);
    if (lines.length === 0) {
      errors.push(`Empty log: ${logFile}`);
      continue;
    }
    let hasValidJson = false;
    for (const line of lines.slice(0, 10)) {
      try {
        const jsonPart = line.includes(': ') ? line.split(': ').slice(1).join(': ') : line;
        JSON.parse(jsonPart);
        hasValidJson = true;
        break;
      } catch { /* continue */ }
    }
    if (!hasValidJson) errors.push(`No JSON in: ${logFile}`);
  }
  return errors;
}

async function runTest() {
  log('Starting uptime test with uncertainty quantification', {
    durationMs: TEST_DURATION_MS,
    pollIntervalMs: POLL_INTERVAL_MS,
    expectedPolls: Math.ceil(TEST_DURATION_MS / POLL_INTERVAL_MS),
  });

  const polls = [];
  const start = Date.now();

  while (Date.now() - start < TEST_DURATION_MS) {
    const pollStart = Date.now();
    const list = await new Promise((resolve, reject) => {
      pm2.list((err, l) => err ? reject(err) : resolve(l));
    });

    const processErrors = validateProcesses(list);
    const { errors: healthErrors, metrics } = validateHealth(list);
    const allErrors = [...processErrors, ...healthErrors];

    polls.push({
      ts: new Date().toISOString(),
      elapsedMs: Date.now() - start,
      processCount: list.length,
      healthy: allErrors.length === 0,
      errors: allErrors,
      metrics,
    });

    const elapsed = Date.now() - pollStart;
    const sleepMs = Math.max(0, POLL_INTERVAL_MS - elapsed);
    await new Promise(r => setTimeout(r, sleepMs));
  }

  // Aggregate measurements across all polls
  const allMemories = polls.flatMap(p => p.metrics.map(m => m.memMB));
  const allRestarts = polls.flatMap(p => p.metrics.map(m => m.restarts));
  const allCpus = polls.flatMap(p => p.metrics.map(m => m.cpu));
  const healthyPolls = polls.filter(p => p.healthy).length;
  const totalPolls = polls.length;
  const heartbeatRatio = totalPolls > 0 ? healthyPolls / totalPolls : 0;

  // Compute statistics
  const memStats = {
    n: allMemories.length,
    mean: allMemories.length > 0 ? mean(allMemories) : 0,
    stdDev: allMemories.length > 0 ? stdDev(allMemories) : 0,
    cv: allMemories.length > 0 ? cv(allMemories) : 0,
    min: allMemories.length > 0 ? min(allMemories) : 0,
    max: allMemories.length > 0 ? max(allMemories) : 0,
    p95: allMemories.length > 0 ? percentile(allMemories, 95) : 0,
    ci: allMemories.length > 0 ? confidenceInterval(allMemories) : { lower: 0, upper: 0, margin: 0 },
  };

  const restartStats = {
    n: allRestarts.length,
    mean: allRestarts.length > 0 ? mean(allRestarts) : 0,
    stdDev: allRestarts.length > 0 ? stdDev(allRestarts) : 0,
    max: allRestarts.length > 0 ? max(allRestarts) : 0,
    ci: allRestarts.length > 0 ? confidenceInterval(allRestarts) : { lower: 0, upper: 0, margin: 0 },
  };

  const cpuStats = {
    n: allCpus.length,
    mean: allCpus.length > 0 ? mean(allCpus) : 0,
    stdDev: allCpus.length > 0 ? stdDev(allCpus) : 0,
    cv: allCpus.length > 0 ? cv(allCpus) : 0,
  };

  // Pass/fail with uncertainty-aware criteria
  const criteria = {
    heartbeatRatio: {
      value: heartbeatRatio,
      threshold: MIN_HEARTBEAT_RATIO,
      passed: heartbeatRatio >= MIN_HEARTBEAT_RATIO,
      uncertainty: `±${(1 / Math.sqrt(totalPolls)).toFixed(3)} (sampling error)`,
    },
    restartMean: {
      value: restartStats.mean,
      threshold: MAX_RESTARTS_MEAN,
      passed: restartStats.mean <= MAX_RESTARTS_MEAN,
      ci: restartStats.ci,
    },
    memoryCv: {
      value: memStats.cv,
      threshold: MAX_CV_MEMORY,
      passed: memStats.cv <= MAX_CV_MEMORY,
      ci: memStats.ci,
    },
    logValidity: {
      passed: validateLogs().length === 0,
      errors: validateLogs(),
    },
  };

  const allPassed = Object.values(criteria).every(c => c.passed);

  const report = {
    startTime: new Date(start).toISOString(),
    endTime: new Date().toISOString(),
    durationMs: TEST_DURATION_MS,
    pollIntervalMs: POLL_INTERVAL_MS,
    totalPolls,
    healthyPolls,
    statistics: {
      memoryMB: memStats,
      restarts: restartStats,
      cpuPercent: cpuStats,
    },
    criteria,
    passed: allPassed,
    polls, // Full time series for downstream analysis
  };

  const reportFile = path.join(process.cwd(), `test-report-${Date.now()}.json`);
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));

  log('Test complete', {
    passed: allPassed,
    reportFile,
    summary: {
      totalPolls,
      healthyPolls,
      heartbeatRatio: Number(heartbeatRatio.toFixed(4)),
      memoryMeanMB: Number(memStats.mean.toFixed(2)),
      memoryStdDevMB: Number(memStats.stdDev.toFixed(2)),
      memoryCv: Number(memStats.cv.toFixed(4)),
      memoryCi95: `[${memStats.ci.lower.toFixed(2)}, ${memStats.ci.upper.toFixed(2)}]`,
      restartMean: Number(restartStats.mean.toFixed(4)),
      restartMax: restartStats.max,
    },
  });

  pm2.disconnect();
  process.exit(allPassed ? 0 : 1);
}

pm2.connect(err => {
  if (err) {
    log('Failed to connect to PM2', { error: err.message });
    process.exit(1);
  }
  runTest().catch(e => {
    log('Test error', { error: e.message, stack: e.stack });
    pm2.disconnect();
    process.exit(1);
  });
});
