const api = 'https://openrouter.ai/api/v1'
export const DAY = 86_400_000
export const METADATA_GAP = 20_000
const prefix = 'chat-panel:'
const fallbackLocks = new Map()

export function read(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(prefix + key)) ?? fallback
  } catch {
    return fallback
  }
}

export function write(key, value) {
  localStorage.setItem(prefix + key, JSON.stringify(value))
}

export function locked(key, run) {
  if (navigator.locks) return navigator.locks.request(prefix + key, run)
  const task = (fallbackLocks.get(key) ?? Promise.resolve()).then(run)
  fallbackLocks.set(key, task.catch(() => {}))
  return task
}

export async function request(path, token, body) {
  const headers = token ? { Authorization: 'Bearer ' + token } : {}
  if (body) headers['Content-Type'] = 'application/json'
  const response = await fetch(api + path, {
    headers,
    method: body ? 'POST' : 'GET',
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(body ? 180_000 : 15_000)
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result || result.error) {
    const error = new Error(result?.error?.message || 'OpenRouter HTTP ' + response.status)
    error.status = response.status
    error.retryAfter = response.headers.get('Retry-After')
    throw error
  }
  return result
}

export function retryDelay(value, now = Date.now()) {
  if (!value) return 60_000
  const seconds = Number(value)
  const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - now
  return Math.max(60_000, Number.isFinite(delay) ? delay : 0)
}

export function metadata(key, load) {
  return locked('metadata', async () => {
    const cached = read(key, null)
    if (cached && Date.now() - cached.at < DAY) return cached
    const wait = read('metadata-next', 0) - Date.now()
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait))
    write('metadata-next', Date.now() + METADATA_GAP)
    try {
      const data = await load()
      const entry = { at: Date.now(), data }
      write(key, entry)
      return entry
    } catch (error) {
      if (error.status === 429) write('metadata-next', Date.now() + retryDelay(error.retryAfter))
      throw error
    }
  })
}

const chinaPublishers = new Set([
  '01-ai', 'aion-labs', 'alibaba', 'baai', 'baichuan', 'baidu', 'bytedance',
  'deepseek', 'huawei', 'inclusionai', 'infini-ai', 'kwaipilot', 'meituan',
  'minimax', 'moonshotai', 'netease', 'qwen', 'stepfun', 'tencent', 'thudm',
  'xiaomi', 'z-ai', 'zhipu', 'zhipuai'
])

// ponytail: OpenRouter's global catalog has no inference-country field. Restrict
// CCP requests to known providers and use a cacheable publisher list for models.
const ccpProviders = [
  'amazon-bedrock', 'anthropic', 'azure', 'baseten', 'cerebras', 'deepinfra',
  'fireworks', 'google-ai-studio', 'groq', 'mistral', 'nvidia', 'openai', 'together'
]

const autoRouters = new Set(['openrouter/auto', 'openrouter/auto-code'])
export const isRouter = id => id === 'openrouter/free' || autoRouters.has(id)

export function isBlocked(model, { musk, ccp }) {
  const id = model.id.toLowerCase()
  return (musk && (/^(x-ai|xai)\//.test(id) || /\bgrok\b/i.test(model.name ?? ''))) ||
    (ccp && chinaPublishers.has(id.split('/')[0]))
}

export function routing(model, catalog, preferences) {
  const { musk, ccp } = preferences
  const options = ccp ? { provider: { only: ccpProviders } } : {}
  if ((!musk && !ccp) || !isRouter(model)) return { model, ...options }
  if (autoRouters.has(model)) {
    const excluded_models = catalog.filter(entry => isBlocked(entry, preferences)).map(entry => entry.id)
    return { model, ...options, plugins: [{ id: 'auto-router', excluded_models }] }
  }
  // The free router exposes no publisher filter. Use eligible free fallbacks.
  const free = catalog.filter(entry =>
    entry.id.endsWith(':free') && !isBlocked(entry, preferences)
  ).slice(0, 3).map(entry => entry.id)
  if (!free.length) throw new Error('No eligible free models.')
  return { models: free, ...options }
}

export function prices(model) {
  const { prompt, completion } = model.pricing ?? {}
  const rates = [prompt, completion].map(value =>
    value != null && value !== '' && Number(value) >= 0 ? Number(value) * 1_000_000 : Infinity
  )
  return rates
}

export function bill(result) {
  const cost = result.usage?.cost
  const tokens = result.usage?.total_tokens
  return {
    cost: Number.isFinite(cost) && cost >= 0 ? cost : null,
    tokens: Number.isFinite(tokens) && tokens >= 0 ? tokens : 0
  }
}
