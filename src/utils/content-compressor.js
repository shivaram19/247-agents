/**
 * Content-Aware Compressor — Inspired by Headroom
 *
 * Detects content type and applies specialized compression to reduce
 * token usage before sending to LLM. Each compressor preserves
 * semantic value while shrinking byte count.
 *
 * Strategies:
 * - JSON: Deduplicate arrays, sample representative rows
 * - CODE: Preserve signatures/imports, compress function bodies
 * - LOGS: Keep errors/warnings/summaries, collapse repetition
 * - SEARCH: Rank matches, keep top results per file
 * - DIFF: Keep file headers + change lines, trim context
 * - HTML: Extract text content, strip scripts/styles
 * - TEXT: Remove redundant whitespace, extract key sentences
 */

const APPROX_CHARS_PER_TOKEN = 4;

// ─── Content Type Detection ───

const ContentType = {
  JSON: 'json',
  CODE: 'code',
  LOGS: 'logs',
  SEARCH: 'search',
  DIFF: 'diff',
  HTML: 'html',
  TEXT: 'text',
};

// Detection patterns
const _CODE_PATTERNS = {
  python: [/^\s*(def|class|import|from|async def)\s+\w+/, /^\s*@\w+/, /^\s*"""/, /^\s*if __name__\s*==/],
  javascript: [/^\s*(function|const|let|var|class|import|export)\s+/, /^\s*(async\s+function|=>\s*\{)/, /^\s*module\.exports/],
  typescript: [/^\s*(interface|type|enum|namespace)\s+\w+/, /:\s*(string|number|boolean|any|void)\b/],
  go: [/^\s*(func|type|package|import)\s+/, /^\s*func\s+\([^)]+\)\s+\w+/],
  rust: [/^\s*(fn|struct|enum|impl|mod|use|pub)\s+/, /^\s*#\[/],
  java: [/^\s*(public|private|protected)\s+(class|interface|enum)/, /^\s*@\w+/, /^\s*package\s+[\w.]+;/],
};

const _LOG_PATTERNS = [
  /\b(ERROR|FAIL|FAILED|FATAL|CRITICAL)\b/i,
  /\b(WARN|WARNING)\b/i,
  /^\s*\d{4}-\d{2}-\d{2}/,
  /^\s*\[\d{2}:\d{2}:\d{2}\]/,
  /^={3,}|^-{3,}/,
  /^\s*PASSED|^\s*FAILED|^\s*SKIPPED/,
  /^npm ERR!|^yarn error|^cargo error/,
  /Traceback \(most recent call last\)/,
  /^\w*(Error|Exception):/,
  /^\s*at\s+[\w.$]+\(/,
];

const _DIFF_HEADER_RE = /^(diff --git|--- a\/|\+\+\+ b\/|@@\s+-\d+,\d+\s+\+\d+,\d+\s+@@)/;
const _SEARCH_RESULT_RE = /^[^\s:]+:\d+:/;
const _HTML_TAG_RE = /<html[\s>]/i;
const _HTML_DOCTYPE_RE = /^\s*<!doctype\s+html/i;

function detectContentType(content) {
  if (!content || !content.trim()) return { type: ContentType.TEXT };

  // 1. JSON (highest priority)
  const jsonResult = _tryDetectJson(content);
  if (jsonResult) return jsonResult;

  // 2. Diff (very distinctive)
  const diffResult = _tryDetectDiff(content);
  if (diffResult) return diffResult;

  // 3. HTML
  const htmlResult = _tryDetectHtml(content);
  if (htmlResult) return htmlResult;

  // 4. Search results
  const searchResult = _tryDetectSearch(content);
  if (searchResult) return searchResult;

  // 5. Logs
  const logResult = _tryDetectLogs(content);
  if (logResult) return logResult;

  // 6. Code
  const codeResult = _tryDetectCode(content);
  if (codeResult) return codeResult;

  return { type: ContentType.TEXT };
}

function _tryDetectJson(content) {
  const trimmed = content.trim();
  if (!trimmed.startsWith('[') && !trimmed.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      return { type: ContentType.JSON, subtype: 'array', itemCount: parsed.length };
    }
    if (typeof parsed === 'object' && parsed !== null) {
      return { type: ContentType.JSON, subtype: 'object', keyCount: Object.keys(parsed).length };
    }
  } catch { /* not valid JSON */ }
  return null;
}

function _tryDetectDiff(content) {
  const lines = content.split('\n').slice(0, 100);
  let headerMatches = 0;
  let changeMatches = 0;
  for (const line of lines) {
    if (_DIFF_HEADER_RE.test(line)) headerMatches++;
    if (/^[+-][^+-]/.test(line)) changeMatches++;
  }
  if (headerMatches >= 2 || (headerMatches >= 1 && changeMatches >= 3)) {
    return { type: ContentType.DIFF, confidence: Math.min(1, 0.5 + headerMatches * 0.1) };
  }
  return null;
}

function _tryDetectHtml(content) {
  const sample = content.slice(0, 3000);
  const hasDoctype = _HTML_DOCTYPE_RE.test(sample);
  const hasHtmlTag = _HTML_TAG_RE.test(sample);
  const structuralTags = (sample.match(/<(div|span|script|style|link|meta|nav|header|footer|article|section)[\s>]/gi) || []).length;
  if (hasDoctype || hasHtmlTag || structuralTags >= 5) {
    return { type: ContentType.HTML, confidence: Math.min(1, (hasDoctype ? 0.5 : 0) + (hasHtmlTag ? 0.3 : 0) + structuralTags * 0.03) };
  }
  return null;
}

function _tryDetectSearch(content) {
  const lines = content.split('\n').slice(0, 100);
  const nonEmpty = lines.filter(l => l.trim());
  const matching = nonEmpty.filter(l => _SEARCH_RESULT_RE.test(l));
  if (nonEmpty.length > 0 && matching.length / nonEmpty.length >= 0.3) {
    return { type: ContentType.SEARCH, confidence: Math.min(1, 0.4 + (matching.length / nonEmpty.length) * 0.6) };
  }
  return null;
}

function _tryDetectLogs(content) {
  const lines = content.split('\n').slice(0, 200);
  let patternMatches = 0;
  for (const line of lines) {
    for (const pattern of _LOG_PATTERNS) {
      if (pattern.test(line)) { patternMatches++; break; }
    }
  }
  const nonEmpty = lines.filter(l => l.trim());
  if (nonEmpty.length > 0 && patternMatches / nonEmpty.length >= 0.1) {
    return { type: ContentType.LOGS, confidence: Math.min(1, 0.3 + (patternMatches / nonEmpty.length) * 0.5) };
  }
  return null;
}

function _tryDetectCode(content) {
  const lines = content.split('\n').slice(0, 100);
  let bestLang = null;
  let bestScore = 0;
  for (const [lang, patterns] of Object.entries(_CODE_PATTERNS)) {
    let score = 0;
    for (const line of lines) {
      for (const pattern of patterns) {
        if (pattern.test(line)) { score++; break; }
      }
    }
    if (score > bestScore) { bestScore = score; bestLang = lang; }
  }
  if (bestScore >= 3) {
    return { type: ContentType.CODE, language: bestLang, confidence: Math.min(1, 0.4 + bestScore * 0.05) };
  }
  return null;
}

// ─── Compression Strategies ───

function compress(content, options = {}) {
  const { maxTokens = 2000, preserveRatio = 0.3, query = '' } = options;
  const detected = detectContentType(content);
  const info = detected || { type: ContentType.TEXT };

  const originalTokens = estimateTokens(content);
  let compressed;

  switch (info.type) {
    case ContentType.JSON:
      compressed = compressJson(content, maxTokens, preserveRatio);
      break;
    case ContentType.CODE:
      compressed = compressCode(content, info.language, maxTokens, preserveRatio);
      break;
    case ContentType.LOGS:
      compressed = compressLogs(content, maxTokens);
      break;
    case ContentType.SEARCH:
      compressed = compressSearch(content, maxTokens);
      break;
    case ContentType.DIFF:
      compressed = compressDiff(content, maxTokens);
      break;
    case ContentType.HTML:
      compressed = compressHtml(content, maxTokens);
      break;
    default:
      compressed = compressText(content, maxTokens, query);
  }

  const compressedTokens = estimateTokens(compressed);
  const ratio = originalTokens > 0 ? compressedTokens / originalTokens : 1;

  return {
    compressed,
    original: content,
    originalTokens,
    compressedTokens,
    ratio,
    strategy: info.type,
    metadata: info,
  };
}

// ─── JSON Compression ───

function compressJson(content, maxTokens, preserveRatio) {
  try {
    const parsed = JSON.parse(content.trim());
    if (Array.isArray(parsed)) {
      return compressJsonArray(parsed, maxTokens, preserveRatio);
    }
    if (typeof parsed === 'object' && parsed !== null) {
      return compressJsonObject(parsed, maxTokens);
    }
  } catch { /* fallback */ }
  return compressText(content, maxTokens);
}

function compressJsonArray(arr, maxTokens, preserveRatio) {
  if (arr.length === 0) return '[]';

  // If small enough, keep as-is
  const str = JSON.stringify(arr, null, 2);
  if (estimateTokens(str) <= maxTokens) return str;

  // For arrays of objects: deduplicate + sample
  if (arr.length > 0 && typeof arr[0] === 'object' && arr[0] !== null) {
    // Deduplicate by stringifying
    const seen = new Set();
    const unique = [];
    for (const item of arr) {
      const key = JSON.stringify(item);
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(item);
      }
    }

    // Sample: keep first N, last N, and evenly spaced middle samples
    const maxKeep = Math.max(3, Math.floor(unique.length * preserveRatio));
    let sampled;
    if (unique.length <= maxKeep) {
      sampled = unique;
    } else {
      const firstN = Math.max(1, Math.floor(maxKeep * 0.3));
      const lastN = Math.max(1, Math.floor(maxKeep * 0.15));
      const middleCount = maxKeep - firstN - lastN;
      const first = unique.slice(0, firstN);
      const last = unique.slice(-lastN);
      const middle = [];
      if (middleCount > 0 && unique.length > firstN + lastN) {
        const step = Math.floor((unique.length - firstN - lastN) / (middleCount + 1));
        for (let i = 0; i < middleCount; i++) {
          const idx = firstN + step * (i + 1);
          if (idx < unique.length - lastN) middle.push(unique[idx]);
        }
      }
      sampled = [...first, ...middle, ...last];
    }

    const result = JSON.stringify(sampled, null, 2);
    const suffix = unique.length < arr.length
      ? `\n/* ${arr.length - unique.length} duplicates removed */`
      : '';
    const dropped = arr.length > sampled.length
      ? `\n/* ${arr.length - sampled.length} of ${arr.length} rows shown */`
      : '';
    return result + suffix + dropped;
  }

  // For arrays of primitives: just truncate
  const maxItems = Math.max(10, Math.floor(arr.length * preserveRatio));
  const truncated = arr.slice(0, maxItems);
  let result = JSON.stringify(truncated, null, 2);
  if (arr.length > maxItems) {
    result += `\n/* ${arr.length - maxItems} more items omitted */`;
  }
  return result;
}

function compressJsonObject(obj, maxTokens) {
  const keys = Object.keys(obj);
  const str = JSON.stringify(obj, null, 2);
  if (estimateTokens(str) <= maxTokens) return str;

  // Keep all keys but truncate string values
  const truncated = {};
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.length > 500) {
      truncated[key] = val.slice(0, 500) + '...';
    } else if (Array.isArray(val) && val.length > 20) {
      truncated[key] = val.slice(0, 20);
      truncated[key]._note = `${val.length - 20} more items`;
    } else {
      truncated[key] = val;
    }
  }
  return JSON.stringify(truncated, null, 2);
}

// ─── Code Compression ───

function compressCode(content, language, maxTokens, preserveRatio) {
  const lines = content.split('\n');
  if (estimateTokens(content) <= maxTokens) return content;

  // Preserve imports, signatures, type definitions
  // Compress function bodies to placeholders
  const result = [];
  let inBody = false;
  let bodyDepth = 0;
  let braceLang = !['python'].includes(language);
  let indentStack = [];
  let omittedCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    // Preserve empty lines (sparingly)
    if (!trimmed) {
      if (result.length > 0 && result[result.length - 1].trim()) {
        result.push(line);
      }
      continue;
    }

    // Preserve import/using statements
    if (/^\s*(import|from|using|require|#include|#import|package)\s/.test(trimmed)) {
      result.push(line);
      continue;
    }

    // Preserve class/function/struct/enum definitions (signatures)
    const isSignature = /^\s*(def |class |function |fn |func |struct |enum |interface |type |impl |mod |pub |async def |const .*=>|let .*=>|var .*=>)/.test(trimmed);
    const isDecorator = /^\s*@\w+/.test(trimmed);
    const isClosingBrace = braceLang && /^\s*[}\]]/.test(trimmed);

    if (isDecorator || isSignature) {
      // End any previous body compression
      if (omittedCount > 0) {
        const indent = _detectIndent(lines, Math.max(0, i - omittedCount - 1));
        const commentPrefix = language === 'python' ? '#' : '//';
        result.push(`${indent}${commentPrefix} [${omittedCount} lines omitted]`);
        if (language === 'python') result.push(`${indent}pass`);
        omittedCount = 0;
      }
      result.push(line);
      inBody = true;
      continue;
    }

    if (isClosingBrace) {
      if (omittedCount > 0) {
        const indent = _detectIndent(lines, Math.max(0, i - omittedCount - 1));
        const commentPrefix = language === 'python' ? '#' : '//';
        result.push(`${indent}${commentPrefix} [${omittedCount} lines omitted]`);
        omittedCount = 0;
      }
      result.push(line);
      inBody = false;
      continue;
    }

    // For Python, detect body by indentation
    if (!braceLang && inBody) {
      const currentIndent = line.length - line.trimStart().length;
      const sigIndent = result.length > 0 ? result[result.length - 1].length - result[result.length - 1].trimStart().length : 0;
      if (currentIndent <= sigIndent && trimmed) {
        // Body ended
        if (omittedCount > 0) {
          const commentPrefix = '#';
          result.push(`${' '.repeat(sigIndent + 4)}${commentPrefix} [${omittedCount} lines omitted]`);
          result.push(`${' '.repeat(sigIndent + 4)}pass`);
          omittedCount = 0;
        }
        inBody = false;
      }
    }

    // Skip comments (non-docstring)
    if (trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('/*') || trimmed.startsWith('*')) {
      omittedCount++;
      continue;
    }

    // In body: omit
    if (inBody) {
      omittedCount++;
      continue;
    }

    // Top-level code: keep sparingly
    result.push(line);
  }

  // Handle trailing omitted
  if (omittedCount > 0) {
    const lastKeptIdx = result.length - 1;
    const indent = lastKeptIdx >= 0 ? _detectIndent([result[lastKeptIdx]], 0) : '    ';
    const commentPrefix = language === 'python' ? '#' : '//';
    result.push(`${indent}${commentPrefix} [${omittedCount} lines omitted]`);
  }

  return result.join('\n');
}

function _detectIndent(lines, idx) {
  for (let i = idx; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim()) {
      return line.slice(0, line.length - line.trimStart().length);
    }
  }
  return '    ';
}

// ─── Log Compression ───

function compressLogs(content, maxTokens) {
  const lines = content.split('\n');
  if (estimateTokens(content) <= maxTokens) return content;

  const errorPatterns = [/\bERROR\b/i, /\bFAIL(ED)?\b/i, /\bFATAL\b/i, /\bCRITICAL\b/i, /Exception:/i, /Traceback/i];
  const warnPatterns = [/\bWARN(ING)?\b/i];
  const summaryPatterns = [/^={3,}/, /^-{3,}/, /^\d+ (passed|failed|skipped|error)/i, /^(Tests?|Suites?):?\s+\d+/i];

  const selected = [];
  const errors = [];
  const warns = [];
  const summaries = [];
  const contextWindow = 2;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const isError = errorPatterns.some(p => p.test(line));
    const isWarn = warnPatterns.some(p => p.test(line));
    const isSummary = summaryPatterns.some(p => p.test(line));

    if (isError) {
      const start = Math.max(0, i - contextWindow);
      const end = Math.min(lines.length, i + contextWindow + 1);
      errors.push({ lines: lines.slice(start, end), idx: i });
    } else if (isWarn) {
      warns.push(line);
    } else if (isSummary) {
      summaries.push(line);
    }
  }

  // Keep first error, last error, some warnings, all summaries
  if (errors.length > 0) selected.push(...errors[0].lines);
  if (errors.length > 1) selected.push(...errors[errors.length - 1].lines);
  if (warns.length > 0) selected.push(...warns.slice(0, 5));
  if (summaries.length > 0) selected.push(...summaries);

  const result = selected.join('\n');
  const omitted = lines.length - selected.length;
  if (omitted > 0) {
    return result + `\n[${omitted} lines omitted: ${errors.length} errors, ${warns.length} warnings, ${summaries.length} summaries]`;
  }
  return result;
}

// ─── Search Result Compression ───

function compressSearch(content, maxTokens) {
  const lines = content.split('\n');
  if (estimateTokens(content) <= maxTokens) return content;

  // Group by file
  const files = {};
  for (const line of lines) {
    const match = line.match(/^([^:]+):(\d+):(.*)$/);
    if (match) {
      const [, file, lineNum, text] = match;
      if (!files[file]) files[file] = [];
      files[file].push({ lineNum: parseInt(lineNum), text });
    }
  }

  const maxFiles = 10;
  const maxPerFile = 5;
  const fileNames = Object.keys(files).slice(0, maxFiles);

  const result = [];
  for (const file of fileNames) {
    const matches = files[file];
    const kept = matches.slice(0, maxPerFile);
    for (const m of kept) {
      result.push(`${file}:${m.lineNum}:${m.text}`);
    }
    if (matches.length > maxPerFile) {
      result.push(`[... and ${matches.length - maxPerFile} more matches in ${file}]`);
    }
  }

  if (Object.keys(files).length > maxFiles) {
    result.push(`[... and ${Object.keys(files).length - maxFiles} more files]`);
  }

  return result.join('\n');
}

// ─── Diff Compression ───

function compressDiff(content, maxTokens) {
  const lines = content.split('\n');
  if (estimateTokens(content) <= maxTokens) return content;

  const result = [];
  let inHunk = false;
  let contextLines = 0;
  const maxContext = 2;
  let omittedContext = 0;

  for (const line of lines) {
    const isHeader = /^(diff --git|index |--- |\+\+\+ |@@ )/.test(line);
    const isChange = /^[+-][^+-]/.test(line) || /^[+-]$/.test(line);
    const isContext = /^ /.test(line);

    if (isHeader) {
      if (omittedContext > 0) {
        result.push(` [${omittedContext} context lines omitted]`);
        omittedContext = 0;
      }
      result.push(line);
      inHunk = line.startsWith('@@');
      contextLines = 0;
      continue;
    }

    if (isChange) {
      if (omittedContext > 0) {
        result.push(` [${omittedContext} context lines omitted]`);
        omittedContext = 0;
      }
      result.push(line);
      contextLines = 0;
      continue;
    }

    if (isContext) {
      if (contextLines < maxContext) {
        if (omittedContext > 0) {
          result.push(` [${omittedContext} context lines omitted]`);
          omittedContext = 0;
        }
        result.push(line);
        contextLines++;
      } else {
        omittedContext++;
      }
      continue;
    }

    // Other lines (metadata, etc.)
    result.push(line);
  }

  if (omittedContext > 0) {
    result.push(` [${omittedContext} context lines omitted]`);
  }

  return result.join('\n');
}

// ─── HTML Compression ───

function compressHtml(content, maxTokens) {
  // Strip tags and extract text
  let text = content
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&\w+;/g, ' ')
    .replace(/&#[0-9]+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (estimateTokens(text) <= maxTokens) return text;

  // Truncate to token limit
  const maxChars = maxTokens * APPROX_CHARS_PER_TOKEN;
  return text.slice(0, maxChars) + (text.length > maxChars ? '\n[... truncated]' : '');
}

// ─── Plain Text Compression ───

function compressText(content, maxTokens, query = '') {
  if (estimateTokens(content) <= maxTokens) return content;

  // Strategy: extract key sentences, remove redundant whitespace
  let text = content.replace(/\n{3,}/g, '\n\n'); // Collapse blank lines

  // If still too long, extract sentences containing query keywords
  const maxChars = maxTokens * APPROX_CHARS_PER_TOKEN;

  if (text.length <= maxChars) return text;

  // Sentence extraction
  const sentences = text.match(/[^.!?\n]+[.!?\n]+/g) || [text];

  if (query) {
    const queryWords = query.toLowerCase().split(/\s+/).filter(w => w.length > 3);
    // Score sentences by query relevance
    const scored = sentences.map(s => {
      const lower = s.toLowerCase();
      let score = 0;
      for (const word of queryWords) {
        if (lower.includes(word)) score += 1;
      }
      // Boost first and last sentences
      return { sentence: s, score };
    });

    // Keep top sentences by score, plus first and last
    scored.sort((a, b) => b.score - a.score);
    const topSentences = scored.slice(0, Math.max(5, Math.floor(sentences.length * 0.3)));
    const topSet = new Set(topSentences.map(s => s.sentence));
    if (sentences.length > 0) topSet.add(sentences[0]);
    if (sentences.length > 1) topSet.add(sentences[sentences.length - 1]);

    // Reassemble in original order
    const kept = sentences.filter(s => topSet.has(s));
    text = kept.join(' ');
  }

  if (text.length > maxChars) {
    text = text.slice(0, maxChars) + '\n[... truncated]';
  }

  return text;
}

// ─── Utilities ───

function estimateTokens(text) {
  return Math.ceil(text.length / APPROX_CHARS_PER_TOKEN);
}

module.exports = {
  compress,
  detectContentType,
  ContentType,
  estimateTokens,
  compressJson,
  compressCode,
  compressLogs,
  compressSearch,
  compressDiff,
  compressHtml,
  compressText,
};
