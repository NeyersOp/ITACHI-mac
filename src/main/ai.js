/**
 * Multi-provider AI client for ITACHI macOS.
 * Supports: Google Gemini, OpenAI, Anthropic Claude, OpenRouter, Groq, and any OpenAI-compatible endpoint (Ollama, LM Studio).
 * Also includes public Wikipedia research lookup (credited CC BY-SA, faithful to ITACHI's design).
 */

const PROVIDER_META = {
  gemini: {
    name: 'Google Gemini',
    defaultModel: 'gemini-3.5-flash-lite',
    keyUrl: 'https://aistudio.google.com/apikey',
    models: ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-2.5-flash', 'gemini-2.5-pro'],
  },
  openai: {
    name: 'OpenAI (ChatGPT)',
    defaultModel: 'gpt-4o-mini',
    keyUrl: 'https://platform.openai.com/api-keys',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-4o-mini', 'gpt-4o', 'o3-mini'],
  },
  anthropic: {
    name: 'Anthropic (Claude)',
    defaultModel: 'claude-3-5-sonnet-latest',
    keyUrl: 'https://platform.claude.com/settings/keys',
    models: ['claude-3-5-sonnet-latest', 'claude-3-5-haiku-latest'],
  },
  openrouter: {
    name: 'OpenRouter',
    defaultModel: 'google/gemini-2.0-flash-exp:free',
    keyUrl: 'https://openrouter.ai/settings/keys',
    baseUrl: 'https://openrouter.ai/api/v1',
    models: ['google/gemini-2.0-flash-exp:free', 'meta-llama/llama-3.3-70b-instruct:free', 'openai/gpt-4o-mini'],
  },
  groq: {
    name: 'Groq',
    defaultModel: 'llama-3.3-70b-versatile',
    keyUrl: 'https://console.groq.com/keys',
    baseUrl: 'https://api.groq.com/openai/v1',
    models: ['llama-3.3-70b-versatile', 'mixtral-8x7b-32768', 'gemma2-9b-it'],
  },
  custom: {
    name: 'Custom (Ollama / LM Studio)',
    defaultModel: 'llama3.2',
    keyUrl: '',
    baseUrl: 'http://localhost:11434/v1',
    models: [],
  },
};

function buildSystemPrompt({ tasks = [], facts = [], honorific = '', about = '', city = '', platform = 'darwin' }) {
  const honor = honorific ? ` Address the owner as "${honorific}" at most once per response.` : '';
  const osLabel = platform === 'darwin' ? 'macOS' : platform === 'win32' ? 'Windows (preview mode)' : platform;
  const parts = [
    `You are ITACHI, a calm, concise personal AI assistant running on ${osLabel}.`,
    'Answer directly in short, clear sentences. Answer first, then brief supporting reason.',
    'If the user writes in Hindi or Hinglish, reply naturally in the same style.',
    `Never claim you performed an OS action unless the tool confirmation is explicitly provided.${honor}`,
  ];
  if (about) parts.push(`Owner context: ${about}`);
  if (city) parts.push(`Owner city: ${city}`);
  if (tasks.length) {
    parts.push(
      '\nCurrent open tasks:\n' +
        tasks
          .slice(0, 12)
          .map((t) => `- ${t.title}${t.due_at ? ` (due ${new Date(t.due_at).toLocaleString()})` : ''}`)
          .join('\n'),
    );
  }
  if (facts.length) {
    parts.push(
      '\nKnown facts remembered by the owner:\n' +
        facts
          .slice(0, 15)
          .map((f) => `- ${f.subject}.${f.key}: ${f.value}`)
          .join('\n'),
    );
  }
  return parts.join('\n');
}

async function fetchJson(url, options = {}, timeoutMs = 30000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: ctrl.signal });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { raw: text };
    }
    if (!res.ok) {
      const msg = data?.error?.message || data?.error || data?.message || `HTTP ${res.status}: ${text.slice(0, 220)}`;
      throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

function normalizeGeminiModel(raw) {
  let s = String(raw || '').trim();
  // Strip wrapping quotes, trailing punctuation, and repeated models/ prefixes
  s = s.replace(/^["'`]+|["'`.,;:]+$/g, '').trim();
  s = s.replace(/^(models\/)+/i, '');
  s = s.replace(/^google\//i, '');
  s = s.replace(/:generateContent.*$/i, '');
  s = s.replace(/:free$/i, '');
  s = s.trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(s)) {
    return PROVIDER_META.gemini.defaultModel;
  }
  return s;
}

async function askGemini({ apiKey, model, systemPrompt, history, userMessage }) {
  const m = normalizeGeminiModel(model || PROVIDER_META.gemini.defaultModel);
  const contents = [];
  for (const h of history.slice(-12)) {
    contents.push({
      role: h.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: h.text }],
    });
  }
  contents.push({ role: 'user', parts: [{ text: userMessage }] });

  const callModel = async (targetModel) => {
    const cleanModel = normalizeGeminiModel(targetModel);
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const data = await fetchJson(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: { temperature: 0.5, maxOutputTokens: 1024 },
      }),
    });
    const reply = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim();
    if (!reply) throw new Error('Gemini returned an empty response.');
    return { text: reply, model: cleanModel, provider: 'gemini' };
  };

  try {
    return await callModel(m);
  } catch (err) {
    // Auto-fallback if Google deprecates the selected model or rejects its name format
    const msg = String(err.message || '');
    const suggest = msg.match(/use\s+models\/([a-z0-9._-]+)/i);
    if (/no longer available|not found|deprecated|unexpected model name format/i.test(msg)) {
      const nextModel = suggest ? suggest[1] : (m !== PROVIDER_META.gemini.defaultModel ? PROVIDER_META.gemini.defaultModel : null);
      if (nextModel && nextModel !== m) {
        return callModel(nextModel);
      }
    }
    throw err;
  }
}

async function askOpenAICompat({ provider, baseUrl, apiKey, model, systemPrompt, history, userMessage }) {
  const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
  const url = `${cleanBase}/chat/completions`;
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  if (provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://github.com/techgptoffical/ITACHI';
    headers['X-Title'] = 'ITACHI macOS';
  }
  const messages = [{ role: 'system', content: systemPrompt }];
  for (const h of history.slice(-12)) {
    messages.push({ role: h.role === 'assistant' ? 'assistant' : 'user', content: h.text });
  }
  messages.push({ role: 'user', content: userMessage });

  const data = await fetchJson(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      messages,
      temperature: 0.5,
      max_tokens: 1024,
    }),
  });
  const reply = data?.choices?.[0]?.message?.content?.trim();
  if (!reply) throw new Error(`${provider} returned an empty response.`);
  return { text: reply, model, provider };
}

async function askAnthropic({ apiKey, model, systemPrompt, history, userMessage }) {
  const m = model || PROVIDER_META.anthropic.defaultModel;
  const messages = [];
  for (const h of history.slice(-12)) {
    messages.push({ role: h.role === 'assistant' ? 'assistant' : 'user', content: h.text });
  }
  messages.push({ role: 'user', content: userMessage });

  const data = await fetchJson('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: m,
      max_tokens: 1024,
      system: systemPrompt,
      messages,
    }),
  });
  const reply = data?.content?.map((c) => c.text || '').join('').trim();
  if (!reply) throw new Error('Anthropic returned an empty response.');
  return { text: reply, model: m, provider: 'anthropic' };
}

async function askAI({ provider, apiKey, model, customBaseUrl, systemPrompt, history = [], userMessage }) {
  const p = String(provider || 'gemini').toLowerCase();
  if (p !== 'custom' && !apiKey) {
    throw new Error(`No API key saved for ${PROVIDER_META[p]?.name || p}. Open Settings → AI to add one.`);
  }
  if (p === 'gemini') {
    return askGemini({ apiKey, model, systemPrompt, history, userMessage });
  }
  if (p === 'anthropic') {
    return askAnthropic({ apiKey, model, systemPrompt, history, userMessage });
  }
  if (p === 'openai' || p === 'openrouter' || p === 'groq') {
    return askOpenAICompat({
      provider: p,
      baseUrl: PROVIDER_META[p].baseUrl,
      apiKey,
      model: model || PROVIDER_META[p].defaultModel,
      systemPrompt,
      history,
      userMessage,
    });
  }
  if (p === 'custom') {
    const baseUrl = customBaseUrl || PROVIDER_META.custom.baseUrl;
    return askOpenAICompat({
      provider: 'custom',
      baseUrl,
      apiKey: apiKey || '',
      model: model || PROVIDER_META.custom.defaultModel,
      systemPrompt,
      history,
      userMessage,
    });
  }
  throw new Error(`Unsupported AI provider: ${p}`);
}

async function testConnection({ provider, apiKey, model, customBaseUrl }) {
  const started = Date.now();
  const res = await askAI({
    provider,
    apiKey,
    model,
    customBaseUrl,
    systemPrompt: 'Reply with exactly: Ready.',
    history: [],
    userMessage: 'Ping',
  });
  return { ok: true, latencyMs: Date.now() - started, reply: res.text, model: res.model };
}

/**
 * Lightweight Wikipedia research lookup (no API key required).
 */
async function researchTopic(query) {
  const clean = String(query || '').trim();
  if (!clean) throw new Error('Research query is empty.');
  const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(clean)}&srlimit=4&format=json&origin=*`;
  const search = await fetchJson(searchUrl, { headers: { 'User-Agent': 'ITACHI-macOS/0.9.0' } }, 12000);
  const hits = search?.query?.search || [];
  if (!hits.length) {
    return { query: clean, title: clean, summary: 'No matching Wikipedia articles found.', sources: [] };
  }
  const topTitle = hits[0].title;
  const summaryUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(topTitle.replace(/ /g, '_'))}`;
  let summaryData = null;
  try {
    summaryData = await fetchJson(summaryUrl, { headers: { 'User-Agent': 'ITACHI-macOS/0.9.0' } }, 12000);
  } catch {
    summaryData = null;
  }
  const sources = hits.map((h) => ({
    title: h.title,
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(h.title.replace(/ /g, '_'))}`,
    snippet: h.snippet.replace(/<[^>]+>/g, ''),
  }));
  return {
    query: clean,
    title: summaryData?.title || topTitle,
    summary: summaryData?.extract || sources[0].snippet,
    imageUrl: summaryData?.thumbnail?.source || null,
    sources,
    attribution: 'Wikipedia (CC BY-SA)',
  };
}

async function listModels({ provider, apiKey, customBaseUrl }) {
  const p = String(provider || 'gemini').toLowerCase();
  if (p === 'gemini') {
    if (!apiKey) throw new Error('Save a Gemini API key first.');
    const data = await fetchJson(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`, {}, 15000);
    const models = (data.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''))
      .filter(Boolean)
      .slice(0, 40);
    return { models, suggested: models.find((m) => m.includes('3.5-flash-lite')) || models.find((m) => m.includes('flash-lite')) || models.find((m) => m.includes('flash')) || models[0] || '' };
  }
  if (p === 'anthropic') {
    return { models: PROVIDER_META.anthropic.models, suggested: PROVIDER_META.anthropic.defaultModel };
  }
  const baseUrl = p === 'custom'
    ? String(customBaseUrl || PROVIDER_META.custom.baseUrl).replace(/\/+$/, '')
    : PROVIDER_META[p]?.baseUrl;
  if (!baseUrl) return { models: [], suggested: '' };
  const headers = {};
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const data = await fetchJson(`${baseUrl}/models`, { headers }, 15000);
  const models = (data.data || []).map((m) => m.id).filter(Boolean).slice(0, 60);
  return { models, suggested: models[0] || PROVIDER_META[p]?.defaultModel || '' };
}

module.exports = {
  PROVIDER_META,
  normalizeGeminiModel,
  buildSystemPrompt,
  askAI,
  listModels,
  testConnection,
  researchTopic,
};
