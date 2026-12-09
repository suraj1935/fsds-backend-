"use strict";

function scrubSecret(text, apiKey) {
  let s = String(text ?? "");
  if (apiKey && typeof apiKey === "string" && apiKey.length >= 4) {
    s = s.split(apiKey).join("[REDACTED_KEY]");
  }
  s = s.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED_KEY]");
  return s;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createLlmClient(options = {}) {
  const baseUrlRaw = options.baseUrl ?? process.env.TALENT_LLM_BASE_URL ?? "";
  const apiKey = options.apiKey ?? process.env.TALENT_LLM_API_KEY ?? "";
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = typeof options.timeoutMs === "number" ? options.timeoutMs : 120000;
  const maxRetries = typeof options.maxRetries === "number" ? options.maxRetries : 3;
  const baseDelayMs = typeof options.baseDelayMs === "number" ? options.baseDelayMs : 500;
  const logger = options.logger || null;

  const baseUrl = baseUrlRaw.replace(/\/+$/, "");

  function safeLog(msg) {
    if (logger && typeof logger.warn === "function") {
      logger.warn(scrubSecret(msg, apiKey));
    }
  }

  async function requestWithRetry(url, init) {
    let retries = 0;
    let lastErr = null;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const start = Date.now();
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        let resp;
        try {
          resp = await fetchImpl(url, {
            ...init,
            redirect: "error",
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timer);
        }

        const latencyMs = Date.now() - start;

        if (resp.status === 429 || (resp.status >= 500 && resp.status < 600)) {
          const bodyPreview = scrubSecret((await resp.text()).slice(0, 200), apiKey);
          lastErr = new Error(`HTTP ${resp.status}: ${bodyPreview}`);
          if (attempt < maxRetries) {
            retries++;
            const delay = baseDelayMs * Math.pow(2, attempt);
            safeLog(`LLM request retry ${retries}/${maxRetries} after HTTP ${resp.status}`);
            await sleep(delay);
            continue;
          }
          const err = new Error(scrubSecret(lastErr.message, apiKey));
          err.retries = retries;
          err.status = resp.status;
          throw err;
        }

        if (!resp.ok) {
          const bodyPreview = scrubSecret((await resp.text()).slice(0, 300), apiKey);
          const err = new Error(`HTTP ${resp.status}: ${bodyPreview}`);
          err.retries = retries;
          err.status = resp.status;
          throw err;
        }

        const data = await resp.json();
        return { data, latencyMs, retries };
      } catch (err) {
        const safeMsg = scrubSecret(err && err.message ? err.message : String(err), apiKey);
        lastErr = new Error(safeMsg);
        if (err && typeof err.status === "number" && err.status !== 429 && err.status < 500) {
          lastErr.retries = retries;
          lastErr.status = err.status;
          throw lastErr;
        }
        if (attempt < maxRetries) {
          retries++;
          const delay = baseDelayMs * Math.pow(2, attempt);
          safeLog(`LLM request retry ${retries}/${maxRetries} after error: ${safeMsg}`);
          await sleep(delay);
          continue;
        }
        lastErr.retries = retries;
        throw lastErr;
      }
    }

    throw lastErr;
  }

  async function listModels() {
    if (!baseUrl) {
      throw new Error("TALENT_LLM_BASE_URL is not set.");
    }
    const headers = { "Content-Type": "application/json" };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }
    const { data, latencyMs, retries } = await requestWithRetry(`${baseUrl}/models`, {
      method: "GET",
      headers,
    });
    const models = Array.isArray(data && data.data) ? data.data : [];
    return {
      models: models.map((m) => m.id || String(m)),
      latencyMs,
      retries,
    };
  }

  async function chatCompletions({ model, messages, responseFormat = null, maxTokens = null, extraBody = null }) {
    if (!baseUrl) {
      throw new Error("TALENT_LLM_BASE_URL is not set.");
    }
    if (!model) {
      throw new Error("LLM model is not specified.");
    }
    const headers = { "Content-Type": "application/json" };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const body = {
      model,
      temperature: 0,
      messages,
      ...(extraBody && typeof extraBody === "object" ? extraBody : {}),
    };
    if (typeof maxTokens === "number" && maxTokens > 0) {
      body.max_tokens = maxTokens;
    }
    if (responseFormat) {
      body.response_format = responseFormat;
    }

    const { data, latencyMs, retries } = await requestWithRetry(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });

    const choice = data && Array.isArray(data.choices) ? data.choices[0] : null;
    const content =
      choice && choice.message && typeof choice.message.content === "string"
        ? choice.message.content
        : "";
    const finishReason = choice && typeof choice.finish_reason === "string" ? choice.finish_reason : null;

    const usage = (data && data.usage) || {};
    return {
      content,
      finishReason,
      latencyMs,
      retries,
      usage: {
        promptTokens: Number(usage.prompt_tokens || 0),
        completionTokens: Number(usage.completion_tokens || 0),
        totalTokens: Number(usage.total_tokens || 0),
      },
    };
  }

  return {
    listModels,
    chatCompletions,
  };
}

module.exports = {
  createLlmClient,
  scrubSecret,
};
