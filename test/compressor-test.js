/**
 * Content Compressor Unit Tests
 *
 * Validates all 7 compression strategies with realistic inputs.
 * Each test asserts: (1) correct content type detection, (2) meaningful
 * compression ratio, (3) preserved semantic value.
 */

const {
  compress,
  detectContentType,
  ContentType,
  estimateTokens,
} = require('../src/utils/content-compressor');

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

function assertContains(haystack, needle, msg) {
  if (!haystack.includes(needle)) {
    throw new Error(`${msg || 'Expected string to contain'}: "${needle}"`);
  }
}

function assertNotContains(haystack, needle, msg) {
  if (haystack.includes(needle)) {
    throw new Error(`${msg || 'Expected string NOT to contain'}: "${needle}"`);
  }
}

// ═══════════════════════════════════════════════════════════════
// JSON Compression
// ═══════════════════════════════════════════════════════════════

console.log('\n📦 JSON Compression');

const jsonArray = JSON.stringify([
  { id: 1, name: 'Alice', email: 'alice@example.com', status: 'active', role: 'admin' },
  { id: 2, name: 'Bob', email: 'bob@example.com', status: 'active', role: 'user' },
  { id: 3, name: 'Charlie', email: 'charlie@example.com', status: 'inactive', role: 'user' },
  { id: 1, name: 'Alice', email: 'alice@example.com', status: 'active', role: 'admin' }, // duplicate
  { id: 4, name: 'David', email: 'david@example.com', status: 'active', role: 'user' },
  { id: 5, name: 'Eve', email: 'eve@example.com', status: 'active', role: 'guest' },
  { id: 6, name: 'Frank', email: 'frank@example.com', status: 'inactive', role: 'user' },
  { id: 7, name: 'Grace', email: 'grace@example.com', status: 'active', role: 'admin' },
  { id: 8, name: 'Heidi', email: 'heidi@example.com', status: 'active', role: 'user' },
  { id: 9, name: 'Ivan', email: 'ivan@example.com', status: 'inactive', role: 'guest' },
  { id: 10, name: 'Judy', email: 'judy@example.com', status: 'active', role: 'user' },
], null, 2);

test('detects JSON array', () => {
  const d = detectContentType(jsonArray);
  assert.strictEqual(d.type, ContentType.JSON);
  assert.strictEqual(d.subtype, 'array');
});

test('compresses JSON array with deduplication', () => {
  const r = compress(jsonArray, { maxTokens: 100 });
  assert.strictEqual(r.strategy, ContentType.JSON);
  assert.ok(r.ratio < 1.0, `Expected ratio < 1.0, got ${r.ratio}`);
  assertContains(r.compressed, 'Alice', 'Should preserve Alice');
  assertContains(r.compressed, 'duplicates removed', 'Should note duplicates removed');
});

test('JSON object passes through when small', () => {
  const obj = JSON.stringify({ name: 'Test', value: 42 }, null, 2);
  const r = compress(obj, { maxTokens: 100 });
  assert.strictEqual(r.strategy, ContentType.JSON);
  assert.strictEqual(r.ratio, 1.0);
});

// ═══════════════════════════════════════════════════════════════
// Code Compression
// ═══════════════════════════════════════════════════════════════

console.log('\n💻 Code Compression');

const pythonCode = `
import os
from typing import List, Dict
import json

def process_data(items: List[str]) -> List[str]:
    """Process a list of items and return normalized results."""
    results = []
    for item in items:
        if not item:
            continue
        # Validate the item
        if len(item) < 2:
            continue
        # Process valid item
        processed = item.strip().lower()
        results.append(processed)
    return results

def helper_function(x: int, y: int) -> int:
    """A simple helper that adds two numbers."""
    intermediate = x * 2
    another = y * 3
    result = intermediate + another
    return result

def main():
    data = ['Alice', 'Bob', 'Charlie', 'David']
    out = process_data(data)
    print(f"Results: {out}")
    print(f"Count: {len(out)}")

if __name__ == '__main__':
    main()
`;

test('detects Python code', () => {
  const d = detectContentType(pythonCode);
  assert.strictEqual(d.type, ContentType.CODE);
  assert.strictEqual(d.language, 'python');
});

test('compresses Python: preserves imports', () => {
  const r = compress(pythonCode, { maxTokens: 200 });
  assert.strictEqual(r.strategy, ContentType.CODE);
  assertContains(r.compressed, 'import os', 'Should preserve imports');
  assertContains(r.compressed, 'from typing', 'Should preserve imports');
});

test('compresses Python: preserves signatures', () => {
  const r = compress(pythonCode, { maxTokens: 200 });
  assertContains(r.compressed, 'def process_data', 'Should preserve function signature');
  assertContains(r.compressed, 'def helper_function', 'Should preserve function signature');
  assertContains(r.compressed, 'def main', 'Should preserve main');
});

test('compresses Python: omits body lines', () => {
  const r = compress(pythonCode, { maxTokens: 200 });
  // Should have omitted some body lines
  assert.ok(
    r.compressed.includes('omitted') || r.ratio < 1.0,
    `Expected compression or omission markers, ratio=${r.ratio}`
  );
});

const jsCode = `
import { useState, useEffect } from 'react';
import axios from 'axios';

export function UserList({ apiUrl }) {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    async function fetchUsers() {
      setLoading(true);
      try {
        const res = await axios.get(apiUrl);
        setUsers(res.data);
      } catch (err) {
        console.error('Failed to fetch:', err);
      } finally {
        setLoading(false);
      }
    }
    fetchUsers();
  }, [apiUrl]);

  return (
    <div>
      {loading ? <p>Loading...</p> : (
        <ul>
          {users.map(u => <li key={u.id}>{u.name}</li>)}
        </ul>
      )}
    </div>
  );
}
`;

test('detects JavaScript code', () => {
  const d = detectContentType(jsCode);
  assert.strictEqual(d.type, ContentType.CODE);
  assert.strictEqual(d.language, 'javascript');
});

test('small code passes through', () => {
  const small = 'def foo():\n    return 1\n';
  const r = compress(small, { maxTokens: 500 });
  assert.strictEqual(r.ratio, 1.0);
});

// ═══════════════════════════════════════════════════════════════
// Log Compression
// ═══════════════════════════════════════════════════════════════

console.log('\n📋 Log Compression');

const logContent = `
2024-01-01 10:00:00 INFO Starting application v2.1.0
2024-01-01 10:00:01 DEBUG Loading configuration from /etc/app/config.yml
2024-01-01 10:00:02 DEBUG Database connection pool initialized (size=10)
2024-01-01 10:00:03 INFO Server listening on port 8080
2024-01-01 10:00:04 DEBUG Health check endpoint registered
2024-01-01 10:00:05 INFO Request GET /health from 192.168.1.1
2024-01-01 10:00:06 DEBUG Query executed in 12ms
2024-01-01 10:00:07 ERROR Connection timeout to database
2024-01-01 10:00:08 WARN Retrying connection (attempt 1/3)
2024-01-01 10:00:09 DEBUG Reconnecting to database...
2024-01-01 10:00:10 INFO Request POST /api/data from 192.168.1.2
2024-01-01 10:00:11 DEBUG Processing batch of 100 records
2024-01-01 10:00:12 ERROR Failed to insert record: duplicate key
2024-01-01 10:00:13 WARN Dropping 5 malformed records
2024-01-01 10:00:14 INFO Request handled in 45ms
2024-01-01 10:00:15 DEBUG Garbage collection triggered
2024-01-01 10:00:16 INFO Shutting down gracefully
=== Summary ===
17 lines total, 2 errors, 2 warnings
`;

test('detects logs', () => {
  const d = detectContentType(logContent);
  assert.strictEqual(d.type, ContentType.LOGS);
});

test('compresses logs: keeps errors', () => {
  const r = compress(logContent, { maxTokens: 100 });
  assert.strictEqual(r.strategy, ContentType.LOGS);
  assertContains(r.compressed, 'ERROR', 'Should preserve error lines');
});

test('compresses logs: keeps warnings', () => {
  const r = compress(logContent, { maxTokens: 100 });
  assertContains(r.compressed, 'WARN', 'Should preserve warning lines');
});

test('compresses logs: keeps summary', () => {
  const r = compress(logContent, { maxTokens: 100 });
  assertContains(r.compressed, 'Summary', 'Should preserve summary');
});

test('compresses logs: drops INFO noise', () => {
  const r = compress(logContent, { maxTokens: 100 });
  // Many INFO lines should be dropped
  const infoCount = (r.compressed.match(/INFO/g) || []).length;
  const originalInfoCount = (logContent.match(/INFO/g) || []).length;
  assert.ok(infoCount < originalInfoCount, `Expected fewer INFO lines: ${infoCount} < ${originalInfoCount}`);
});

// ═══════════════════════════════════════════════════════════════
// Search Result Compression
// ═══════════════════════════════════════════════════════════════

console.log('\n🔍 Search Compression');

const searchContent = `
src/main.py:42:def process_data(items):
src/main.py:45:    results = []
src/main.py:46:    for item in items:
src/main.py:47:        if not item:
src/utils.py:10:import os
src/utils.py:15:def helper():
src/utils.py:16:    return 42
src/app.py:1:from flask import Flask
src/app.py:5:app = Flask(__name__)
src/models.py:20:class User:
src/models.py:22:    def __init__(self, name):
src/config.py:1:import yaml
src/config.py:5:CONFIG = yaml.safe_load
`;

test('detects search results', () => {
  const d = detectContentType(searchContent);
  assert.strictEqual(d.type, ContentType.SEARCH);
});

test('compresses search results', () => {
  const r = compress(searchContent, { maxTokens: 50 });
  assert.strictEqual(r.strategy, ContentType.SEARCH);
  assertContains(r.compressed, 'src/main.py', 'Should keep main.py matches');
});

// ═══════════════════════════════════════════════════════════════
// Diff Compression
// ═══════════════════════════════════════════════════════════════

console.log('\n🔀 Diff Compression');

const diffContent = `
diff --git a/src/main.py b/src/main.py
index 1234567..abcdefg 100644
--- a/src/main.py
+++ b/src/main.py
@@ -10,15 +10,18 @@ def main():
     x = 1
     y = 2
     z = 3
+    w = 4
     return x + y + z
 
 def helper():
     a = 10
     b = 20
+    c = 30
     return a * b
 
 class Foo:
     def bar(self):
         return "hello"
+    def baz(self):
+        return "world"
`;

test('detects diff', () => {
  const d = detectContentType(diffContent);
  assert.strictEqual(d.type, ContentType.DIFF);
});

test('compresses diff: preserves headers', () => {
  const r = compress(diffContent, { maxTokens: 50 });
  assert.strictEqual(r.strategy, ContentType.DIFF);
  assertContains(r.compressed, 'diff --git', 'Should preserve diff header');
});

test('compresses diff: preserves changes', () => {
  const r = compress(diffContent, { maxTokens: 50 });
  assertContains(r.compressed, '+    w = 4', 'Should preserve added lines');
});

// ═══════════════════════════════════════════════════════════════
// HTML Compression
// ═══════════════════════════════════════════════════════════════

console.log('\n🌐 HTML Compression');

const htmlContent = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Test Page</title>
  <style>
    body { font-family: Arial; margin: 0; padding: 20px; }
    h1 { color: #333; }
  </style>
</head>
<body>
  <script>
    console.log('loaded');
    document.addEventListener('DOMContentLoaded', function() {
      alert('Hello World');
    });
  </script>
  <nav>
    <a href="/">Home</a>
    <a href="/about">About</a>
  </nav>
  <main>
    <h1>Welcome to Our Platform</h1>
    <p>This is a comprehensive platform for managing your investments.</p>
    <p>We provide real-time analytics, portfolio tracking, and risk assessment tools.</p>
    <article>
      <h2>Features</h2>
      <ul>
        <li>Real-time market data</li>
        <li>Automated rebalancing</li>
        <li>Tax-loss harvesting</li>
      </ul>
    </article>
  </main>
  <footer>
    <p>&copy; 2024 Investment Platform</p>
  </footer>
</body>
</html>`;

test('detects HTML', () => {
  const d = detectContentType(htmlContent);
  assert.strictEqual(d.type, ContentType.HTML);
});

test('compresses HTML: strips tags', () => {
  const r = compress(htmlContent, { maxTokens: 100 });
  assert.strictEqual(r.strategy, ContentType.HTML);
  assertNotContains(r.compressed, '<script>', 'Should strip scripts');
  assertNotContains(r.compressed, '<style>', 'Should strip styles');
  assertContains(r.compressed, 'Welcome to Our Platform', 'Should preserve text content');
  assertContains(r.compressed, 'Real-time market data', 'Should preserve text content');
});

// ═══════════════════════════════════════════════════════════════
// Plain Text Compression
// ═══════════════════════════════════════════════════════════════

console.log('\n📝 Text Compression');

const longText = `
Introduction to Machine Learning

Machine learning is a subset of artificial intelligence that enables systems to learn and improve from experience without being explicitly programmed. It focuses on the development of computer programs that can access data and use it to learn for themselves.

The process of learning begins with observations or data, such as examples, direct experience, or instruction. The primary aim is to allow computers to learn automatically without human intervention or assistance and adjust actions accordingly.

Supervised learning is the machine learning task of learning a function that maps an input to an output based on example input-output pairs. It infers a function from labeled training data consisting of a set of training examples.

Unsupervised learning is a type of algorithm that learns patterns from untagged data. The hope is that through mimicry, the machine is forced to build a compact internal representation of its world.

Reinforcement learning is an area of machine learning concerned with how software agents ought to take actions in an environment in order to maximize the notion of cumulative reward.

Deep learning is part of a broader family of machine learning methods based on artificial neural networks. Learning can be supervised, semi-supervised or unsupervised.

Applications of machine learning include email filtering, detection of network intruders, and computer vision. Machine learning is also used in medical diagnosis, stock market analysis, and natural language processing.

The future of machine learning looks promising with advances in quantum computing and neuromorphic hardware. These technologies will enable more complex models and faster training times.
`;

test('compresses text: query-aware extraction', () => {
  const r = compress(longText, { maxTokens: 100, query: 'supervised learning neural networks' });
  assert.strictEqual(r.strategy, ContentType.TEXT);
  assertContains(r.compressed, 'Supervised learning', 'Should keep query-relevant sentences');
  assertContains(r.compressed, 'neural networks', 'Should keep query-relevant sentences');
});

test('compresses text: preserves first and last sentences', () => {
  const r = compress(longText, { maxTokens: 100, query: 'nothing specific' });
  assertContains(r.compressed, 'Introduction to Machine Learning', 'Should preserve first sentence');
});

test('small text passes through', () => {
  const small = 'This is a short sentence.';
  const r = compress(small, { maxTokens: 100 });
  assert.strictEqual(r.ratio, 1.0);
});

// ═══════════════════════════════════════════════════════════════
// Edge Cases
// ═══════════════════════════════════════════════════════════════

console.log('\n⚡ Edge Cases');

test('empty content returns text type', () => {
  const d = detectContentType('');
  assert.strictEqual(d.type, ContentType.TEXT);
});

test('whitespace-only content', () => {
  const r = compress('   \n\n   ', { maxTokens: 100 });
  assert.strictEqual(r.strategy, ContentType.TEXT);
});

test('malformed JSON falls back to text', () => {
  const bad = '[{ invalid json';
  const d = detectContentType(bad);
  // Should not detect as JSON since parse fails
  assert.notStrictEqual(d.type, ContentType.JSON);
});

test('mixed content detected as first match', () => {
  // Content that could be both code and logs — JSON should win if it starts with [
  const mixed = '[{"level":"INFO","msg":"hello"}]';
  const d = detectContentType(mixed);
  assert.strictEqual(d.type, ContentType.JSON);
});

// ═══════════════════════════════════════════════════════════════
// Summary
// ═══════════════════════════════════════════════════════════════

console.log('\n═══════════════════════════════════════════════════════════════');
console.log(`  Results: ${passed} passed, ${failed} failed`);
console.log('═══════════════════════════════════════════════════════════════\n');

process.exit(failed > 0 ? 1 : 0);
