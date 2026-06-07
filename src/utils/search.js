/**
 * Real API clients for web search agents.
 * Uses Node.js built-in https — zero dependencies.
 */
const https = require('https');

const USER_AGENT = 'Mozilla/5.0 ( research-bot/1.0; +https://example.com/bot)';

function fetchJson(url, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: timeoutMs, headers: { 'User-Agent': USER_AGENT } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return fetchJson(res.headers.location, timeoutMs).then(resolve).catch(reject);
      }
      if (res.statusCode !== 200) {
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { reject(new Error('Invalid JSON: ' + e.message)); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
  });
}

async function searchGitHubRepos(query) {
  const encoded = encodeURIComponent(query);
  const url = `https://api.github.com/search/repositories?q=${encoded}&sort=updated&per_page=5`;
  const data = await fetchJson(url);
  return (data.items || []).map(item => ({
    title: item.full_name,
    url: item.html_url,
    description: item.description || '',
    stars: item.stargazers_count,
    updated: item.updated_at,
  }));
}

async function searchHackerNews(query) {
  const encoded = encodeURIComponent(query);
  const url = `https://hn.algolia.com/api/v1/search?query=${encoded}&tags=story&hitsPerPage=5`;
  const data = await fetchJson(url);
  return (data.hits || []).map(item => ({
    title: item.title,
    url: item.url || `https://news.ycombinator.com/item?id=${item.objectID}`,
    author: item.author,
    points: item.points,
    created: item.created_at,
  }));
}

async function searchDummyJson(query) {
  const encoded = encodeURIComponent(query);
  const url = `https://dummyjson.com/products/search?q=${encoded}&limit=5`;
  const data = await fetchJson(url);
  return (data.products || []).map(item => ({
    title: item.title,
    url: `https://dummyjson.com/products/${item.id}`,
    description: item.description,
    category: item.category,
    price: item.price,
  }));
}

module.exports = { fetchJson, searchGitHubRepos, searchHackerNews, searchDummyJson };
