<script setup>
import { bill, isBlocked, isRouter, locked, metadata, prices, read, request, routing, write } from './utils/openrouter.js'

const { token = '', model = '', incognito = false } = read('preferences', {})
const preferences = reactive({ token, model, incognito })
const tokenInput = ref(preferences.token)
const saved = ref(read('chats', { selected: '', list: [] }))
const privateChats = ref({ selected: '', list: [] })
const workspace = computed(() => preferences.incognito ? privateChats.value : saved.value)
const chat = computed(() => workspace.value.list.find(entry => entry.id === workspace.value.selected))
const catalog = ref(read('text-catalog', null)?.data ?? [])
const budget = ref(null)
const totals = ref(read('totals', { cost: 0, tokens: 0 }))
const busy = ref('')
const error = ref('')
const catalogError = ref('')
const budgetError = ref('')
const editIndex = ref(-1)
const editText = ref('')
const rename = ref(false)
const name = ref('')
let timer
let keyRefreshTimer
let keyVersion = 0
let catalogPending = false
let budgetPending = false

watch(preferences, () => persist('preferences', preferences), { flush: 'sync' })
watch(tokenInput, input => {
  const token = input.trim()
  if (token === preferences.token) return
  preferences.token = token
  budget.value = null
  budgetError.value = ''
  keyVersion++
  clearTimeout(keyRefreshTimer)
  keyRefreshTimer = setTimeout(() => {
    keyRefreshTimer = undefined
    void refreshBudget()
  }, 500)
})
watch(saved, () => persist('chats', saved.value), { deep: true, flush: 'sync' })
watch(chat, () => {
  editIndex.value = -1
  rename.value = false
  error.value = ''
})

const models = computed(() => catalog.value
  .filter(model => !/\(batch\)$/i.test(model.name))
  .filter(model => !isBlocked(model))
  .map(model => ({ ...model, rates: prices(model) }))
  .sort((a, b) => {
    const router = Number(isRouter(b.id)) - Number(isRouter(a.id))
    return router || (a.rates[0] + a.rates[1]) - (b.rates[0] + b.rates[1]) || a.name.localeCompare(b.name)
  }))
const selectedModel = computed(() => models.value.find(model => model.id === preferences.model))
const canSend = computed(() => !!(preferences.token && selectedModel.value && !busy.value))
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 8 })
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 })

function persist(key, value) {
  try {
    write(key, value)
  } catch {
    error.value = 'Browser storage is unavailable or full.'
  }
}

function newChat() {
  const entry = { id: crypto.randomUUID(), title: 'New chat', draft: '', messages: [] }
  workspace.value.list.unshift(entry)
  workspace.value.selected = entry.id
}

function toggleIncognito(value) {
  preferences.incognito = value
  privateChats.value = { selected: '', list: [] }
  if (!chat.value) newChat()
}

function removeChat() {
  if (!chat.value || !confirm('Delete this chat?')) return
  workspace.value.list = workspace.value.list.filter(entry => entry.id !== chat.value.id)
  workspace.value.selected = workspace.value.list[0]?.id ?? ''
  if (!chat.value) newChat()
}

function renameChat() {
  if (name.value.trim()) chat.value.title = name.value.trim()
  rename.value = false
}

async function refreshCatalog() {
  if (catalogPending) return
  catalogPending = true
  try {
    const { data } = await metadata('text-catalog', async () => {
      const { data } = await request('/models?output_modalities=text&input_modalities=text')
      // OpenRouter's text filter also matches models that return text alongside audio or images.
      return data.filter(({ architecture }) =>
        architecture?.input_modalities?.includes('text') &&
        architecture.output_modalities?.length === 1 &&
        architecture.output_modalities[0] === 'text'
      )
        .map(({ id, name, pricing }) => ({ id, name, pricing }))
    })
    catalog.value = data
    catalogError.value = ''
  } catch (failure) {
    catalogError.value = failure.message
  } finally {
    catalogPending = false
  }
}

async function refreshBudget() {
  if (keyRefreshTimer || budgetPending || !preferences.token) return
  budgetPending = true
  const token = preferences.token
  const version = keyVersion
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
    const key = 'budget-' + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
    budget.value = version === keyVersion ? read(key, null)?.data ?? null : budget.value
    const { data } = await metadata(key, async () => {
      if (version !== keyVersion) throw new Error('API key changed')
      const { data } = await request('/key', token)
      const { limit, limit_remaining, limit_reset, usage_monthly } = data
      return { limit, limit_remaining, limit_reset, usage_monthly }
    })
    if (version === keyVersion) {
      budget.value = data
      budgetError.value = ''
    }
  } catch (failure) {
    if (version === keyVersion) budgetError.value = failure.message
  } finally {
    budgetPending = false
    if (version !== keyVersion) void refreshBudget()
  }
}

function refresh() {
  void refreshCatalog()
  void refreshBudget()
}

function syncTotals(event) {
  if (event.key === 'chat-panel:totals') totals.value = read('totals', totals.value)
}

onMounted(() => {
  if (!chat.value) newChat()
  refresh()
  timer = setInterval(refresh, 60_000)
  window.addEventListener('focus', refresh)
  window.addEventListener('storage', syncTotals)
})
onUnmounted(() => {
  clearInterval(timer)
  clearTimeout(keyRefreshTimer)
  window.removeEventListener('focus', refresh)
  window.removeEventListener('storage', syncTotals)
})

function rateLabel(model) {
  if (isRouter(model.id)) return model.id === 'openrouter/free' ? 'Free' : 'Variable'
  if (model.rates.every(rate => rate === 0)) return 'Free'
  if (!model.rates.every(Number.isFinite)) return 'Variable'
  return model.rates.map(rate => money.format(rate)).join(' / ') + ' per 1M in/out'
}

async function copy(content) {
  try {
    await navigator.clipboard.writeText(content)
  } catch (failure) {
    error.value = failure.message
  }
}

async function complete(operation, index) {
  const entry = chat.value
  if (!entry || !canSend.value) return
  const content = (operation === 'edit' ? editText.value : entry.draft).trim()
  if (operation !== 'retry' && !content) return
  const history = operation === 'send' ? [...entry.messages] : entry.messages.slice(0, index)
  if (operation !== 'retry') history.push({ role: 'user', content })
  const token = preferences.token
  busy.value = entry.id
  error.value = ''
  try {
    const result = await request('/chat/completions', token, {
      ...routing(selectedModel.value.id, catalog.value),
      messages: history.map(({ role, content }) => ({ role, content })),
      usage: { include: true }
    })
    const { cost, tokens } = bill(result)
    await locked('totals', () => {
      const current = read('totals', totals.value)
      totals.value = { cost: current.cost + (cost ?? 0), tokens: current.tokens + tokens }
      persist('totals', totals.value)
    })
    const choice = result.choices?.[0]
    if (typeof choice?.message?.content !== 'string' || choice.error || choice.finish_reason === 'error') {
      throw new Error(choice?.error?.message || 'OpenRouter returned no text reply.')
    }
    const reply = { role: 'assistant', content: choice.message.content, model: result.model, provider: result.provider, cost }
    if (operation === 'retry') {
      entry.messages.splice(index, 1, reply)
    } else {
      entry.messages = [...history, reply]
      if (operation === 'send' && entry.draft.trim() === content) entry.draft = ''
      if (entry.title === 'New chat') entry.title = content.replace(/\s+/g, ' ').slice(0, 60)
    }
    if (chat.value === entry) editIndex.value = -1
  } catch (failure) {
    error.value = failure.message
  } finally {
    busy.value = ''
  }
}
</script>

<template>
  <UApp>
    <div class="mx-auto max-w-6xl space-y-3 p-3">
      <header class="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h1 class="font-semibold">chat-panel</h1>
        <div class="text-sm">Total spent {{ money.format(totals.cost) }} · {{ number.format(totals.tokens) }} tokens</div>
        <div v-if="budget" class="text-sm">
          <span v-if="budget.usage_monthly != null">Key this month {{ money.format(budget.usage_monthly) }}</span>
          <span v-if="budget.limit != null">
            · {{ budget.limit_reset || 'Key' }} budget {{ money.format(budget.limit) }}
            <template v-if="budget.limit_remaining != null"> · {{ money.format(budget.limit_remaining) }} left</template>
          </span>
        </div>
      </header>

      <div class="flex flex-wrap items-center gap-2 border-y border-default py-2">
        <UInput v-model="tokenInput" aria-label="OpenRouter token" type="password" placeholder="OpenRouter token" autocomplete="off" class="w-full sm:w-auto" />
        <select v-model="preferences.model" aria-label="Model" class="w-full min-w-0 rounded border border-default bg-default p-1.5 text-sm sm:w-auto sm:max-w-96">
          <option value="" disabled>{{ models.length ? 'Select model' : 'No models available' }}</option>
          <option v-if="preferences.model && !selectedModel" :value="preferences.model" disabled>Select model</option>
          <option v-for="model in models" :key="model.id" :value="model.id">{{ model.name }} · {{ rateLabel(model) }}</option>
        </select>
        <span class="text-sm text-muted">{{ number.format(models.length) }} {{ models.length === 1 ? 'model' : 'models' }}</span>
        <label class="inline-flex items-center gap-1 text-sm">
          <input type="checkbox" :checked="preferences.incognito" :disabled="!!busy" @change="toggleIncognito($event.target.checked)"> Incognito
        </label>
      </div>

      <p v-if="catalogError || budgetError || error" role="alert" class="wrap-anywhere text-sm text-error">
        {{ [catalogError, budgetError, error].filter(Boolean).join(' · ') }}
      </p>

      <main class="grid grid-cols-1 gap-3 md:grid-cols-[12rem_minmax(0,1fr)]">
        <aside class="flex min-w-0 items-start gap-1 md:block md:space-y-1" aria-label="Chats">
          <UButton size="sm" class="shrink-0" aria-label="New chat" @click="newChat">
            <span
              aria-hidden="true"
              class="relative h-4 w-[7px] before:absolute before:inset-x-0 before:top-1/2 before:h-px before:-translate-y-1/2 before:bg-current after:absolute after:top-1/2 after:left-1/2 after:h-[7px] after:w-px after:-translate-1/2 after:bg-current"
            />
          </UButton>
          <ul class="flex min-w-0 gap-1 overflow-x-auto md:block md:max-h-[70vh] md:overflow-y-auto">
            <li v-for="entry in workspace.list" :key="entry.id" class="max-w-48 shrink-0">
              <button
                type="button" class="w-full truncate rounded px-2 py-1 text-left text-sm hover:bg-muted"
                :class="{ 'bg-elevated font-medium': entry.id === workspace.selected }"
                :aria-current="entry.id === workspace.selected ? 'true' : undefined"
                @click="workspace.selected = entry.id"
              >{{ entry.title }}</button>
            </li>
          </ul>
        </aside>

        <section v-if="chat" class="flex min-w-0 flex-col gap-2">
          <form v-if="rename" class="flex gap-1" @submit.prevent="renameChat">
            <UInput v-model="name" aria-label="Chat name" class="min-w-0 max-sm:flex-1" />
            <UButton type="submit" label="Save" />
            <UButton variant="ghost" label="Cancel" @click="rename = false" />
          </form>
          <div v-else class="flex items-center gap-1 border-b border-default pb-1">
            <h2 class="mr-auto min-w-0 truncate text-sm font-medium">{{ chat.title }}</h2>
            <UButton size="xs" variant="ghost" square aria-label="Rename chat" title="Rename chat" @click="name = chat.title; rename = true">
              <svg aria-hidden="true" class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="m15 5 4 4M4 20l4-.8L20 7a2.8 2.8 0 0 0-4-4L4.8 15.2 4 20Z" />
              </svg>
            </UButton>
            <UButton size="xs" variant="ghost" color="error" square aria-label="Delete chat" title="Delete chat" :disabled="busy === chat.id" @click="removeChat">
              <svg aria-hidden="true" class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3 6h18M9 6V3h6v3M5 6l1 14h12l1-14M10 10v6m4-6v6" />
              </svg>
            </UButton>
          </div>

          <ol class="flex min-h-48 flex-col gap-2" aria-label="Messages">
            <li
              v-for="(message, index) in chat.messages" :key="index"
              class="max-w-[95%] rounded border border-default p-2 text-sm sm:max-w-[85%]"
              :class="message.role === 'user' ? 'self-end bg-elevated' : 'self-start'"
            >
              <div class="mb-1 wrap-anywhere text-xs text-muted">
                {{ message.role === 'user' ? 'You' : [message.model || 'Assistant', message.provider, message.cost == null ? 'Cost unavailable' : number.format(message.cost * 100) + '¢'].filter(Boolean).join(' · ') }}
              </div>
              <form v-if="editIndex === index" class="space-y-1" @submit.prevent="complete('edit', index)">
                <UTextarea v-model="editText" aria-label="Edit message" class="w-full" autoresize />
                <UButton type="submit" size="xs" :disabled="!canSend || !editText.trim()" label="Save and regenerate" />
                <UButton size="xs" variant="ghost" label="Cancel" :disabled="!!busy" @click="editIndex = -1" />
              </form>
              <template v-else>
                <p class="whitespace-pre-wrap wrap-anywhere">{{ message.content }}</p>
                <div class="mt-1 flex flex-wrap gap-1">
                  <UButton size="xs" variant="ghost" label="Copy" @click="copy(message.content)" />
                  <UButton v-if="message.role === 'user'" size="xs" variant="ghost" label="Edit" :disabled="!!busy" @click="editIndex = index; editText = message.content" />
                  <UButton v-else size="xs" variant="ghost" label="Regenerate" :disabled="!canSend" @click="complete('retry', index)" />
                </div>
              </template>
            </li>
            <li v-if="busy === chat.id" role="status" class="text-sm text-muted">Waiting for reply…</li>
          </ol>

          <form class="flex items-end gap-2" @submit.prevent="complete('send')">
            <UTextarea v-model="chat.draft" aria-label="Message" placeholder="Message" class="min-w-0 flex-1" autoresize :maxrows="8" />
            <UButton type="submit" square aria-label="Send message" title="Send message" :disabled="!canSend || !chat.draft.trim()">
              <svg aria-hidden="true" class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="m22 2-7 20-4-9-9-4 20-7ZM11 13 22 2" />
              </svg>
            </UButton>
          </form>
        </section>
      </main>
      <footer class="border-t border-default pt-2 text-xs text-muted">
        We filter out models that are incompatible with this text chat or that deliberately produce propaganda or misinformation.
      </footer>
    </div>
  </UApp>
</template>
