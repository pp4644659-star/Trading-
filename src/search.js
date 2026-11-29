// Tavily internet search. Returns plain text the AI can read.
export function searchEnabled() {
  return Boolean(process.env.TAVILY_API_KEY);
}

export async function webSearch(query) {
  const key = process.env.TAVILY_API_KEY;
  if (!key) return 'Web search is not configured.';

  try {
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        query,
        search_depth: 'basic',
        max_results: 5,
        include_answer: true,
      }),
      signal: AbortSignal.timeout(20000),
    });

    if (!res.ok) return `Search failed (HTTP ${res.status}).`;

    const data = await res.json();
    const lines = [];
    if (data.answer) lines.push(`Summary: ${data.answer}`);
    for (const r of data.results || []) {
      const snippet = String(r.content || '').slice(0, 400);
      lines.push(`- ${r.title} (${r.url}): ${snippet}`);
    }
    return lines.join('\n') || 'No results found.';
  } catch (err) {
    return `Search failed: ${err.message}`;
  }
}
