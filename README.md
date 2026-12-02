# chat-panel

A minimalistic LLM chat panel using OpenRouter APIs.

Use Node.js 24.15 or a newer 24.x release and pnpm 11.25.0.

```sh
pnpm install --frozen-lockfile
pnpm dev
pnpm test
pnpm build
```

In the GitHub repository, select **GitHub Actions** under **Settings → Pages → Source**. The Pages workflow builds and publishes the contents of `.output/public` on pushes to `main` or when run manually.

- Use an OpenRouter API key. The browser stores it in local storage and sends it directly to OpenRouter. Incognito opens a separate in-memory chat list and discards it on reload or when disabled. Saved chats, the key, preferences, and the spending counter stay in local storage.
- The model selector shows OpenRouter's catalog rates in USD per million input and output tokens. Actual charges and provider names come from completed requests. The key budget is a daily snapshot. Total spent covers reported charges from this browser, including regenerated and deleted replies.
- Metadata refreshes when the site is open and the cached data is at least 24 hours old. Requests are serialized and spaced at least 20 seconds apart. A rate-limit response delays the next metadata request for at least a minute or as long as OpenRouter requests.
- Musk excludes xAI/Grok. CCP excludes known Chinese publishers and restricts completions to an allowlist of providers. OpenRouter's global catalog has no inference-country field, so the filter cannot verify where each provider runs inference. With either filter on, the Free Models Router option uses up to three eligible free models from the catalog as fallbacks.
