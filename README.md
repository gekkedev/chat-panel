# chat-panel

A minimalistic LLM chat panel using OpenRouter APIs.

Use Node.js 24.15 or a newer 24.x release and pnpm 11.25.0.

```sh
pnpm install --frozen-lockfile
pnpm dev
pnpm test
pnpm build
```

- Your OpenRouter key and saved chats stay in browser storage. Incognito chats stay in memory.
- The picker shows rates per million tokens. Replies show actual charges.
- The model catalog and key budget refresh daily while the app is open.
- We filter out models that are incompatible with this text chat or that deliberately produce propaganda or misinformation.
