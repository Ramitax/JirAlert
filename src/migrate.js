"use strict";

/**
 * One-time carry-over of the local data files when the application folder
 * changes (for example, when the app is renamed).
 *
 * The target always wins: an existing file is never overwritten, so a user who
 * has already moved on cannot have their state replaced by an older copy.
 */

const fs = require("node:fs");
const path = require("node:path");

const DATA_FILES = ["config.json", "state.json", "config.v1.bak", "state.v1.bak"];

/**
 * Copies the files present in `previousDir` and missing from `targetDir`.
 *
 * @returns {Promise<string[]>} the names actually copied
 */
async function carryOverData(previousDir, targetDir, fileNames = DATA_FILES) {
  const copied = [];

  if (!previousDir || !targetDir) {
    return copied;
  }

  for (const name of fileNames) {
    const from = path.join(previousDir, name);
    const to = path.join(targetDir, name);

    if (!fs.existsSync(from) || fs.existsSync(to)) {
      continue;
    }

    try {
      await fs.promises.mkdir(targetDir, { recursive: true });
      await fs.promises.copyFile(from, to);
      copied.push(name);
    } catch {
      // One unreadable file must not stop the others; a lost baseline is
      // recoverable on the next check, a crash on startup is not.
    }
  }

  return copied;
}

module.exports = { DATA_FILES, carryOverData };
