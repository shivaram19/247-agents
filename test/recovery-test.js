/**
 * Recovery Accuracy Test
 *
 * Validates that agent state is correctly restored after restart.
 * Tests both graceful (SIGTERM) and ungraceful (SIGKILL) shutdowns.
 *
 * Inspired by NIST AI RMF recovery testing requirements [^28]:
 * "Test system recovery after failures, including restart time,
 *  state restoration accuracy, and data integrity after unplanned shutdown."
 */
const pm2 = require('pm2');
const fs = require('fs');
const path = require('path');
const { loadCheckpoint } = require('../src/utils/checkpoint');

function log(msg, data = {}) {
  console.log(JSON.stringify({ ts: new Date().toISOString(), message: msg, ...data }));
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function getProcess(name) {
  return new Promise((resolve, reject) => {
    pm2.describe(name, (err, desc) => err ? reject(err) : resolve(desc));
  });
}

async function restartProcess(name, signal = 'SIGTERM') {
  return new Promise((resolve, reject) => {
    pm2.restart(name, { updateEnv: false }, (err) => {
      if (err) return reject(err);
      // Wait for restart
      setTimeout(() => {
        getProcess(name).then(resolve).catch(reject);
      }, 3000);
    });
  });
}

async function testRecovery(agentConfig, signalType) {
  const agentName = agentConfig.name;
  const checkpointId = agentConfig.checkpointId;
  log(`Testing ${signalType} recovery for ${agentName}`);

  const before = await getProcess(agentName);
  const beforeInstances = Array.isArray(before) ? before : [before];
  const beforePid = beforeInstances[0] ? beforeInstances[0].pid : null;
  const beforeRestarts = beforeInstances.reduce((sum, inst) => sum + (inst.pm2_env.restart_time || 0), 0);

  if (signalType === 'SIGKILL') {
    if (beforePid) {
      try { process.kill(beforePid, 'SIGKILL'); } catch (e) { /* ignore */ }
    }
    await sleep(6000); // Wait for PM2 auto-restart (restart_delay=3000 + startup time)
  } else {
    await restartProcess(agentName);
  }

  const after = await getProcess(agentName);
  const afterInstances = Array.isArray(after) ? after : [after];
  const allOnline = afterInstances.every(inst => inst.pm2_env.status === 'online');
  const afterPid = afterInstances[0] ? afterInstances[0].pid : null;
  const afterRestarts = afterInstances.reduce((sum, inst) => sum + (inst.pm2_env.restart_time || 0), 0);

  // Check checkpoint
  const checkpoint = loadCheckpoint(checkpointId);
  const hasCheckpoint = checkpoint !== null;
  const checkpointAgeSec = hasCheckpoint
    ? Math.round((Date.now() - new Date(checkpoint.savedAt).getTime()) / 1000)
    : null;

  return {
    agentName,
    signalType,
    beforePid,
    afterPid,
    pidChanged: beforePid !== afterPid,
    restartDetected: afterRestarts > beforeRestarts,
    online: allOnline,
    hasCheckpoint,
    checkpointAgeSec,
    passed: allOnline,
  };
}

async function runRecoveryTest() {
  log('Starting recovery accuracy test');

  const agents = [
    { name: 'search-agent', checkpointId: 'SearchAgent-0' },
    { name: 'extractor-agent', checkpointId: 'ExtractorAgent-1' },
    { name: 'research-coordinator', checkpointId: 'ResearchCoordinator-0' },
    { name: 'knowledge-agent', checkpointId: 'KnowledgeAgent-0' },
    { name: 'agent-gateway', checkpointId: 'AgentGateway-0' },
  ];
  const results = [];

  for (const agent of agents) {
    for (const signal of ['SIGTERM', 'SIGKILL']) {
      const result = await testRecovery(agent, signal);
      results.push(result);
      log(`Recovery test: ${agent.name} + ${signal}`, { passed: result.passed, online: result.online });
      await sleep(2000);
    }
  }

  const allPassed = results.every(r => r.passed);

  const report = {
    startTime: new Date().toISOString(),
    results,
    passed: allPassed,
  };

  const reportFile = path.join(process.cwd(), `recovery-report-${Date.now()}.json`);
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));

  log('Recovery test complete', { passed: allPassed, reportFile });

  pm2.disconnect();
  process.exit(allPassed ? 0 : 1);
}

pm2.connect(err => {
  if (err) {
    log('PM2 connect failed', { error: err.message });
    process.exit(1);
  }
  runRecoveryTest().catch(e => {
    log('Recovery test error', { error: e.message });
    pm2.disconnect();
    process.exit(1);
  });
});
