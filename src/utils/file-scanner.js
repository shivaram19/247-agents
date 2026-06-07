/**
 * File Scanner — Recursive directory walker with smart filtering
 *
 * Scans directories for text-readable files, skipping common
 * non-document paths (node_modules, .git, SDKs, caches).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Directories to always skip
const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '__pycache__',
  '.venv',
  'venv',
  '.pytest_cache',
  '.mypy_cache',
  '.tox',
  '.next',
  '.nuxt',
  'dist',
  'build',
  'out',
  'target',
  'bin',
  'obj',
  'coverage',
  '.coverage',
  '.husky',
  '.github',
  '.vscode',
  '.idea',
  '.cache',
  '.npm',
  '.pnpm',
  '.yarn',
  '.local/share/uv',
  '.local/share/pnpm',
  '.pub-cache',
  '.rustup',
  'Sdk',
  'platform-tools',
  'build-tools',
  'cmdline-tools',
  'platforms',
  'flutter',
  'Android',
  'android-sdk',
  'go/pkg',
  '.temp',
  '.safety',
  'mngr',
  'pki',
  'nano',
  'fonts',
  'code-server',
  'kotlin',
  'man',
  'applications',
  'pg-admin',
  'test-data',
]);

// File extensions to index
const INDEXABLE_EXTS = new Set([
  '.md', '.txt', '.rst',
  '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs',
  '.py', '.pyi',
  '.go', '.rs', '.java', '.kt', '.scala',
  '.c', '.cpp', '.cc', '.h', '.hpp',
  '.rb', '.php', '.pl',
  '.swift', '.m', '.mm',
  '.sh', '.bash', '.zsh', '.fish',
  '.html', '.htm', '.css', '.scss', '.sass', '.less',
  '.json', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf',
  '.sql', '.graphql', '.gql',
  '.dockerfile', '.makefile', '.cmake',
  '.xml', '.svg',
  '.r', '.jl',
  '.lua', '.vim',
]);

// Max file size to read (5 MB)
const MAX_FILE_SIZE = 5 * 1024 * 1024;

function shouldSkip(dirPath, baseName) {
  if (baseName.startsWith('.')) {
    // Skip hidden dirs EXCEPT .kimi/skills and .kimi/plans which may have useful docs
    if (baseName === '.kimi') return false; // we'll handle .kimi specially
    return true;
  }
  if (SKIP_DIRS.has(baseName)) return true;
  // Skip paths containing known junk
  const lower = dirPath.toLowerCase();
  for (const skip of SKIP_DIRS) {
    if (lower.includes('/' + skip.toLowerCase() + '/')) return true;
  }
  return false;
}

function shouldSkipFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (!INDEXABLE_EXTS.has(ext)) return true;
  try {
    const stat = fs.statSync(filePath);
    if (stat.size > MAX_FILE_SIZE) return true;
    if (stat.size === 0) return true;
  } catch { return true; }
  return false;
}

function computeHash(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

function extractText(filePath) {
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    return content;
  } catch {
    return null;
  }
}

function* walkSync(dir, rootDir = dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    const relativePath = path.relative(rootDir, fullPath);

    if (entry.isDirectory()) {
      // Special case: .kimi/skills and .kimi/plans are useful
      if (entry.name === '.kimi') {
        for (const sub of ['skills', 'plans']) {
          const subPath = path.join(fullPath, sub);
          if (fs.existsSync(subPath)) {
            yield* walkSync(subPath, rootDir);
          }
        }
        continue;
      }
      if (shouldSkip(fullPath, entry.name)) continue;
      yield* walkSync(fullPath, rootDir);
    } else if (entry.isFile()) {
      if (shouldSkipFile(fullPath)) continue;
      yield {
        absolutePath: fullPath,
        relativePath,
        fileName: entry.name,
        extension: path.extname(entry.name).toLowerCase(),
      };
    }
  }
}

async function* walk(dir) {
  for (const item of walkSync(dir)) {
    yield item;
  }
}

function getFileStats(filePath) {
  try {
    const stat = fs.statSync(filePath);
    return {
      size: stat.size,
      mtime: stat.mtime.toISOString(),
      ctime: stat.ctime.toISOString(),
    };
  } catch {
    return null;
  }
}

module.exports = {
  walk,
  walkSync,
  extractText,
  computeHash,
  shouldSkip,
  shouldSkipFile,
  getFileStats,
  INDEXABLE_EXTS,
  MAX_FILE_SIZE,
};
