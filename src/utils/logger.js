/**
 * Structured JSON Logger — Pino-based, async, non-blocking
 *
 * Replaced synchronous console.log with Pino's worker-thread transport
 * to eliminate event-loop blocking under high log volume.
 *
 * Every log entry remains an immutable JSON event readable by PM2,
 * the log shipper, and the dashboard without format changes.
 */
const pino = require('pino');

class Logger {
  constructor(agentName, agentId) {
    const instance = process.env.NODE_APP_INSTANCE || process.env.pm_id || process.pid;
    this.agentId = agentId || `${agentName}-${instance}`;

    this._pino = pino({
      level: process.env.LOG_LEVEL || 'info',
      timestamp: pino.stdTimeFunctions.isoTime,
      base: {
        agent: agentName,
        agentId: this.agentId,
        pid: process.pid,
      },
      formatters: {
        level(label) {
          return { level: label.toUpperCase() };
        },
        log(obj) {
          return {
            ...obj,
            uptimeSeconds: process.uptime(),
            memoryMB: Math.round(process.memoryUsage().rss / 1024 / 1024),
          };
        },
      },
    });
  }

  info(message, meta) { this._pino.info(meta || {}, message); }
  warn(message, meta) { this._pino.warn(meta || {}, message); }
  error(message, meta) { this._pino.error(meta || {}, message); }
  debug(message, meta) { this._pino.debug(meta || {}, message); }

  heartbeat(meta = {}) {
    this._pino.info({ ...meta, eventType: 'HEARTBEAT' }, 'alive');
  }

  checkpoint(state, meta = {}) {
    this._pino.info({ ...meta, eventType: 'CHECKPOINT', checkpointState: state }, 'state-saved');
  }
}

module.exports = { Logger };
