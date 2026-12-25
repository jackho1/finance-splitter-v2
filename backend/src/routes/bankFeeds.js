const express = require('express');
const path = require('path');
const util = require('util');
const { execFile } = require('child_process');
const { asyncRoute, ok } = require('../helpers');

const execFilePromise = util.promisify(execFile);
const router = express.Router();

// Allow overriding the Python interpreter (e.g. a virtualenv) via env var.
// Defaults to the system "python3" so existing setups keep working.
const PYTHON_BIN = process.env.PYTHON_BIN || 'python3';

const FEEDS = {
  shared:   { script: 'shared_bank_feed.py',   label: 'Bank feeds' },
  personal: { script: 'personal_bank_feed.py', label: 'Personal bank feeds' },
  offset:   { script: 'offset_bank_feed.py',   label: 'Offset bank feeds' },
};

function makeHandler(key) {
  const cfg = FEEDS[key];
  const scriptPath = path.join(__dirname, '..', '..', cfg.script);

  return asyncRoute(async (_req, res) => {
    console.log(`Refreshing ${cfg.label} data...`);
    let stdout;
    try {
      // Rejects when the script exits with an error (API down, bad key, database error)
      const result = await execFilePromise(PYTHON_BIN, [scriptPath]);
      stdout = result.stdout;
      console.log(`Python script log: ${result.stderr}`);
    } catch (err) {
      console.error(`Error refreshing ${cfg.label}:`, err);
      return res.status(500).json({
        success: false, error: `Failed to refresh ${cfg.label.toLowerCase()}`, details: err.stderr || err.message,
      });
    }

    const newCount = Number(stdout.match(/NEW_TRANSACTIONS=(\d+)/)?.[1] ?? 0);
    const summary = newCount ? `${newCount} new transaction${newCount === 1 ? '' : 's'}` : 'no new transactions';
    return ok(res, undefined, {
      message: `${cfg.label} refreshed: ${summary}`, new_count: newCount, details: stdout,
    });
  });
}

router.post('/refresh-shared-bank-feeds',   makeHandler('shared'));
router.post('/refresh-personal-bank-feeds', makeHandler('personal'));
router.post('/refresh-offset-bank-feeds',   makeHandler('offset'));

module.exports = router;
