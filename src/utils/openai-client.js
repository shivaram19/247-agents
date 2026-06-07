/**
 * OpenAI Client — Embeddings + Chat + Streaming
 *
 * Wrapper around OpenAI API for:
 * - text-embedding-3-small (384 dims, cheap)
 * - gpt-4o-mini (fast, capable chat)
 * - Streaming responses for real-time UX
 */
const { OpenAI } = require('openai');
const { compress, estimateTokens } = require('./content-compressor');

const apiKey = process.env.OPENAI_API_KEY;
if (!apiKey) {
  console.error('WARNING: OPENAI_API_KEY not set. Chat and embeddings will fail.');
}

const openai = new OpenAI({ apiKey });

const EMBEDDING_MODEL = 'text-embedding-3-small';
const CHAT_MODEL = 'gpt-4o-mini';
const MAX_CONTEXT_TOKENS = 12000; // Leave room for response
const APPROX_CHARS_PER_TOKEN = 4;

/**
 * Generate embedding vector for text.
 * Returns array of 384 floats, or null on error.
 */
async function embed(text) {
  try {
    const response = await openai.embeddings.create({
      model: EMBEDDING_MODEL,
      input: text.slice(0, 8000), // API limit safety
      encoding_format: 'float',
    });
    return response.data[0].embedding;
  } catch (err) {
    console.error('Embedding error:', err.message);
    return null;
  }
}

/**
 * Non-streaming chat completion.
 * Returns { content, usage } or null on error.
 */
async function chat(messages, systemPrompt = null) {
  const msgs = systemPrompt ? [{ role: 'system', content: systemPrompt }, ...messages] : messages;
  try {
    const response = await openai.chat.completions.create({
      model: CHAT_MODEL,
      messages: msgs,
      temperature: 0.7,
      max_tokens: 2000,
    });
    return {
      content: response.choices[0].message.content,
      usage: response.usage,
    };
  } catch (err) {
    console.error('Chat error:', err.message);
    return null;
  }
}

/**
 * Streaming chat completion.
 * Yields text chunks as they arrive.
 */
async function* chatStream(messages, systemPrompt = null) {
  const msgs = systemPrompt ? [{ role: 'system', content: systemPrompt }, ...messages] : messages;
  try {
    const stream = await openai.chat.completions.create({
      model: CHAT_MODEL,
      messages: msgs,
      temperature: 0.7,
      max_tokens: 2000,
      stream: true,
    });

    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta?.content;
      if (delta) yield delta;
    }
  } catch (err) {
    console.error('Chat stream error:', err.message);
    yield '[Error: ' + err.message + ']';
  }
}

/**
 * Summarize a long text into a brief overview.
 */
async function summarize(text, maxLength = 300) {
  const truncated = text.slice(0, 6000);
  const result = await chat(
    [{ role: 'user', content: `Summarize the following text in ${maxLength} characters or less. Be concise and capture the key points:\n\n${truncated}` }],
    'You are a concise summarizer.'
  );
  return result ? result.content : null;
}


/**
 * Build a RAG prompt with retrieved context.
 * Applies content-aware compression to chunks to maximize context density.
 */
function buildRagPrompt(userMessage, chunks, conversationHistory = []) {
  const systemPrompt = `You are a high-grade investor analyst with deep expertise in technology, startups, and strategic analysis. You have access to the user's documents, projects, code, and ideas stored on their machine.

Your job:
1. Analyze deeply — don't just repeat what's in the documents
2. Provide strategic insights, connections between ideas, and actionable recommendations
3. Cite specific files/documents when referencing information
4. Think like an investor evaluating opportunities, risks, and competitive positioning
5. If asked about a project, evaluate: market opportunity, technical feasibility, traction signals, risks

When citing sources, use the format [filename.ext] inline.`;

  // Build context from chunks with content-aware compression
  let contextText = '';
  let contextTokens = 0;
  const maxContextTokens = MAX_CONTEXT_TOKENS - estimateTokens(userMessage) - 500; // Reserve for response

  // Adaptive chunk budget: more tokens for earlier (more relevant) chunks
  const compressionMetrics = [];

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const relevanceDecay = 1 - (i / Math.max(chunks.length, 1)) * 0.5; // First chunk = 1x, last = 0.5x
    const chunkBudget = Math.floor((maxContextTokens / chunks.length) * relevanceDecay * 1.5);
    const effectiveBudget = Math.max(200, Math.min(chunkBudget, 1500));

    // Apply content-aware compression
    const originalText = chunk.text;
    const compressed = compress(originalText, {
      maxTokens: effectiveBudget,
      preserveRatio: 0.4,
      query: userMessage,
    });

    const chunkText = `\n--- ${chunk.file_path || chunk.file_name} ---\n${compressed.compressed}\n`;
    const chunkTokens = estimateTokens(chunkText);

    if (contextTokens + chunkTokens > maxContextTokens) {
      // Try with smaller budget
      const fallback = compress(originalText, { maxTokens: 200, preserveRatio: 0.2, query: userMessage });
      const fallbackText = `\n--- ${chunk.file_path || chunk.file_name} ---\n${fallback.compressed}\n`;
      const fallbackTokens = estimateTokens(fallbackText);
      if (contextTokens + fallbackTokens > maxContextTokens) break;
      contextText += fallbackText;
      contextTokens += fallbackTokens;
      compressionMetrics.push({
        file: chunk.file_path || chunk.file_name,
        strategy: fallback.strategy,
        originalTokens: fallback.originalTokens,
        compressedTokens: fallback.compressedTokens,
        ratio: fallback.ratio,
      });
    } else {
      contextText += chunkText;
      contextTokens += chunkTokens;
      compressionMetrics.push({
        file: chunk.file_path || chunk.file_name,
        strategy: compressed.strategy,
        originalTokens: compressed.originalTokens,
        compressedTokens: compressed.compressedTokens,
        ratio: compressed.ratio,
      });
    }
  }

  // Log compression summary
  if (compressionMetrics.length > 0) {
    const totalOriginal = compressionMetrics.reduce((s, m) => s + m.originalTokens, 0);
    const totalCompressed = compressionMetrics.reduce((s, m) => s + m.compressedTokens, 0);
    const avgRatio = totalCompressed / Math.max(totalOriginal, 1);
    const strategies = [...new Set(compressionMetrics.map(m => m.strategy))];
    console.log(`[RAG] Compressed ${compressionMetrics.length} chunks: ${totalOriginal}→${totalCompressed} tokens (${(avgRatio * 100).toFixed(0)}% of original), strategies: [${strategies.join(', ')}]`);
  }

  const contextMsg = contextText
    ? `Relevant documents from the user's machine:\n${contextText}\n\nBased on the above documents, answer the user's question.`
    : 'No specific documents were found for this query. Answer based on general knowledge, but note that no local documents matched.';

  const messages = [
    { role: 'system', content: systemPrompt },
    ...conversationHistory.slice(-6), // Keep last 6 exchanges for context window
    { role: 'user', content: `${contextMsg}\n\nUser question: ${userMessage}` },
  ];

  return messages;
}

module.exports = {
  embed,
  chat,
  chatStream,
  summarize,
  estimateTokens,
  buildRagPrompt,
  EMBEDDING_MODEL,
  CHAT_MODEL,
};
