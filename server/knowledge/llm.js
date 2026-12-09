// The language model used to phrase answers. Optional: with no LLM_API_KEY, createLlm returns null and the
// chatbot answers by showing the best matching passage instead.
function createLlm(env = process.env) {
  if (!env.LLM_API_KEY) return null;
  let client = null;
  return {
    async complete({ system, user, timeoutMs = 8000 }) {
      if (!client) {
        const { OpenAI } = require("openai");
        client = new OpenAI({ apiKey: env.LLM_API_KEY, baseURL: env.LLM_BASE_URL || "https://ollama.com/v1", maxRetries: 0 });
      }
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const r = await client.chat.completions.create({
          model: env.LLM_MODEL || "llama3.2:3b",
          messages: [{ role: "system", content: system }, { role: "user", content: user }],
          temperature: 0.2,
          max_tokens: 250,
        }, { signal: ctrl.signal });
        return String((r.choices && r.choices[0] && r.choices[0].message && r.choices[0].message.content) || "");
      } finally { clearTimeout(t); }
    },
  };
}
module.exports = { createLlm };
