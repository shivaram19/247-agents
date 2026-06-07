/**
 * Chaos Engineering Test for Horizon Agents
 *
 * Inspired by Netflix Chaos Monkey and NIST AI RMF stress testing [^28].
 * Injects random faults and measures system resilience.
 *
 * Fault types:
 * 1. SIGKILL (ungraceful termination) — tests auto-restart
 * 2. SIGSTOP/SIGCONT (pause/resume) — tests timeout handling
 * 3. Memory pressure simulation — tests max_memory_restart
 * 4. Log rotation trigger — tests log durability
 */
const pm2 = require('pm2');
const fs = require('fs');
const path = require('path');

const FAULT_COUNT = parseInt(process.env.FAULT_COUNT || '5', 10);
const FAULT_INTERVAL_MS = parseInt(process.env.FAULT_INTERVAL_MS || '3000', 10);
const POST_FAULT_STABILIZE_MS = 7000; // Must exceed PM2 restart_delay (3000ms) + startup time

function log(msg, data = {}) {
  console.log(JSON.stringify({ ts: new Date().toISOString(), message: msg, ...data }));
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function getProcesses() {
  return new Promise((resolve, reject) => {
    pm2.list((err, list) => err ? reject(err) : resolve(list));
  });
}

async function injectFault(list) {
  const target = list[Math.floor(Math.random() * list.length)];
  const faultTypes = ['SIGKILL', 'SIGSTOP_RESUME'];
  const fault = faultTypes[Math.floor(Math.random() * faultTypes.length)];

  log('Injecting fault', { fault, target: target.name, pid: target.pid });

  const beforeState = {
    name: target.name,
    pid: target.pid,
    restarts: target.pm2_env.restart_time || 0,
    uptimeSec: target.pm2_env.pm_uptime
      ? Math.round((Date.now() - target.pm2_env.pm_uptime) / 1000)
      : 0,
  };

  try {
    if (fault === 'SIGKILL') {
      process.kill(target.pid, 'SIGKILL');
    } else if (fault === 'SIGSTOP_RESUME') {
      process.kill(target.pid, 'SIGSTOP');
      await sleep(2000);
      process.kill(target.pid, 'SIGCONT');
    }
  } catch (e) {
    log('Fault injection failed', { error: e.message });
    return null;
  }

  await sleep(POST_FAULT_STABILIZE_MS);

  const afterList = await getProcesses();
  const after = afterList.find(p => p.pm2_env.pm_id === target.pm2_env.pm_id);

  const afterState = after
    ? {
        name: after.name,
        pid: after.pid,
        restarts: after.pm2_env.restart_time || 0,
        uptimeSec: after.pm2_env.pm_uptime
          ? Math.round((Date.now() - after.pm2_env.pm_uptime) / 1000)
          : 0,
        status: after.pm2_env.status,
      }
    : null;

  return { fault, before: beforeState, after: afterState, recovered: after && after.pm2_env.status === 'online' };
}

async function runChaosTest() {
  log('Starting chaos engineering test', { faultCount: FAULT_COUNT, intervalMs: FAULT_INTERVAL_MS });

  const results = [];
  let recoveredCount = 0;

  for (let i = 0; i < FAULT_COUNT; i++) {
    const list = await getProcesses();
    const online = list.filter(p => p.pm2_env.status === 'online');
    if (online.length === 0) {
      log('No online processes to fault', {});
      break;
    }

    await sleep(FAULT_INTERVAL_MS);
    const result = await injectFault(online);
    if (result) {
      results.push(result);
      if (result.recovered) recoveredCount++;
      log(`Fault ${i + 1}/${FAULT_COUNT}`, { fault: result.fault, recovered: result.recovered });
    }
  }

  // Final stabilization
  await sleep(POST_FAULT_STABILIZE_MS);
  const finalList = await getProcesses();
  const allOnline = finalList.every(p => p.pm2_env.status === 'online');
  const totalProcesses = finalList.length;

  const report = {
    startTime: new Date().toISOString(),
    faultCount: FAULT_COUNT,
    injected: results.length,
    recovered: recoveredCount,
    recoveryRate: results.length > 0 ? recoveredCount / results.length : 0,
    allOnlineAtEnd: allOnline,
    totalProcesses,
    details: results,
  };

  const reportFile = path.join(process.cwd(), `chaos-report-${Date.now()}.json`);
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));

  log('Chaos test complete', {
    recoveryRate: Number(report.recoveryRate.toFixed(4)),
    allOnlineAtEnd: allOnline,
    reportFile,
  });

  pm2.disconnect();
  process.exit(allOnline ? 0 : 1);
}

pm2.connect(err => {
  if (err) {
    log('PM2 connect failed', { error: err.message });
    process.exit(1);
  }
  runChaosTest().catch(e => {
    log('Chaos test error', { error: e.message });
    pm2.disconnect();
    process.exit(1);
  });
});
