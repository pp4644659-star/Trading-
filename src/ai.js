import { systemPrompt } from './prompt.js';
import { searchEnabled, webSearch } from './search.js';

const MAX_TOOL_ROUNDS = 2;

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'web_search',
      description:
        'Search the internet for current or uncertain information: live prices, market news, economic events, exchange or broker updates, regulations, new coins. Not needed for timeless trading concepts.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Short, specific search query' },
        },
        required: ['query'],
      },
    },
  },
];

// Providers are tried in this order. Any provider without a key is skipped.
function getProviders() {
  return [
    {
      name: 'groq',
      url: 'https://api.groq.com/openai/v1/chat/completions',
      key: process.env.GROQ_API_KEY,
      model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
      extraBody: { reasoning_effort: process.env.GROQ_REASONING_EFFORT || 'medium' },
      extraHeaders: {},
    },
    {
      name: 'openrouter',
      url: 'https://openrouter.ai/api/v1/chat/completions',
      key: process.env.OPENROUTER_API_KEY,
      model: process.env.OPENROUTER_MODEL || 'openai/gpt-oss-120b',
      extraBody: {},
      extraHeaders: {
        'HTTP-Referer': process.env.OPENROUTER_REFERER || 'http://localhost',
        'X-Title': process.env.BOT_NAME || 'TradeMentor',
      },
    },
  ].filter((p) => p.key && p.key.trim());
}

async function callProvider(provider, messages, withTools) {
  const body = {
    model: provider.model,
    messages,
    temperature: 0.5,
    max_tokens: 2000,
    ...provider.extraBody,
  };
  if (withTools) {
    body.tools = TOOLS;
    body.tool_choice = 'auto';
  }

  const res = await fetch(provider.url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${provider.key}`,
      ...provider.extraHeaders,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });

  if (!res.ok) {
    const detail = (await res.text()).slice(0, 200);
    throw new Error(`HTTP ${res.status} ${detail}`);
  }

  const data = await res.json();
  const message = data?.choices?.[0]?.message;
  if (!message) throw new Error('No message in response');
  return message;
}

async function runProvider(provider, history, userName) {
  const messages = [{ role: 'system', content: systemPrompt(userName) }, ...history];

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const allowTools = searchEnabled() && round < MAX_TOOL_ROUNDS;
    const msg = await callProvider(provider, messages, allowTools);

    if (allowTools && msg.tool_calls?.length) {
      messages.push({
        role: 'assistant',
        content: msg.content || null,
        tool_calls: msg.tool_calls,
      });

      for (const call of msg.tool_calls) {
        let result = 'Unknown tool.';
        if (call.function?.name === 'web_search') {
          let query = '';
          try {
            query = JSON.parse(call.function.arguments || '{}').query || '';
          } catch {
            /* ignore bad JSON */
          }
          console.log(`[search] ${query}`);
          result = query ? await webSearch(query) : 'No query provided.';
        }
        messages.push({ role: 'tool', tool_call_id: call.id, content: result });
      }
      continue;
    }

    const text = (msg.content || '').trim();
    if (text) return text;
    throw new Error('Empty response');
  }

  throw new Error('No final answer after tool calls');
}

// Tries Groq first, then OpenRouter. Throws only if every provider fails.
export async function askAI(history, { userName = 'there' } = {}) {
  const providers = getProviders();
  if (!providers.length) {
    throw new Error('No AI provider key configured (set GROQ_API_KEY and/or OPENROUTER_API_KEY)');
  }

  const errors = [];
  for (const provider of providers) {
    try {
      const answer = await runProvider(provider, history, userName);
      console.log(`[ai] answered via ${provider.name}`);
      return answer;
    } catch (err) {
      console.warn(`[ai] ${provider.name} failed: ${err.message}`);
      errors.push(`${provider.name}: ${err.message}`);
    }
  }
  throw new Error(errors.join(' | '));
}
