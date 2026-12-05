import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DAY, bill, metadata, prices, read, retryDelay, routing, write } from '../app/utils/openrouter.js'

test('model filters apply to routed requests', () => {
  const catalog = [
    { id: 'x-ai/grok:free' },
    { id: 'deepseek/example:free' },
    { id: 'google/example:free' },
    { id: 'openai/example:free' }
  ]
  const auto = routing('openrouter/auto', catalog)
  assert.deepEqual(auto.plugins[0].excluded_models, ['x-ai/grok:free', 'deepseek/example:free'])
  assert.ok(auto.provider.only.includes('google-ai-studio'))
  const free = routing('openrouter/free', catalog)
  assert.deepEqual(free.models, ['google/example:free', 'openai/example:free'])
  assert.deepEqual(free.provider, auto.provider)
  assert.deepEqual(routing('google/example:free', catalog), {
    model: 'google/example:free', provider: auto.provider
  })
})

test('prices, actual costs and Retry-After preserve zero and unknown values', () => {
  assert.deepEqual(prices({ pricing: { prompt: '0', completion: '0.000002' } }), [0, 2])
  assert.deepEqual(prices({ pricing: { prompt: '-1' } }), [Infinity, Infinity])
  assert.deepEqual(bill({ usage: { cost: 0, total_tokens: 10 } }), { cost: 0, tokens: 10 })
  assert.deepEqual(bill({ usage: { cost: -1 } }), { cost: null, tokens: 0 })
  assert.equal(retryDelay('120'), 120_000)
  assert.equal(retryDelay('invalid'), 60_000)
})

test('metadata deduplicates concurrent reads and keeps a stale cache after 429', async () => {
  const storage = new Map()
  globalThis.localStorage = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) }
  let calls = 0
  const load = async () => ++calls
  const entries = await Promise.all([metadata('catalog', load), metadata('catalog', load)])
  assert.deepEqual(entries[0], entries[1])
  assert.equal(calls, 1)

  write('catalog', { at: Date.now() - DAY, data: 'stale' })
  write('metadata-next', 0)
  await assert.rejects(metadata('catalog', async () => {
    throw Object.assign(new Error('Rate limited'), { status: 429, retryAfter: '120' })
  }), /Rate limited/)
  assert.equal(read('catalog').data, 'stale')
  assert.ok(read('metadata-next') >= Date.now() + 119_000)
})
