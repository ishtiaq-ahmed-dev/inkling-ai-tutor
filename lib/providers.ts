// Every AI service Inkling can talk to. Shared by the server and the browser, so no secrets in here.

export type ProviderId = "gemini" | "openai" | "anthropic" | "openrouter" | "groq" | "xai" | "mistral" | "ollama" | "lmstudio" | "custom";

export type Provider = {
  id: ProviderId;
  name: string;
  /** Which wire format it speaks. Most of the industry copied OpenAI's, so that covers the long tail. */
  protocol: "gemini" | "anthropic" | "openai";
  base: string;
  /** Runs on the user's machine: called straight from the browser, never through our server. */
  local?: boolean;
  /** Can take the raw mic clip itself (otherwise we transcribe first). */
  audio?: boolean;
  model: string;
  suggestions: string[];
  /** Speech-to-text model, if this service has an OpenAI-style /audio/transcriptions endpoint. */
  stt?: string;
  env?: string;
  keyUrl?: string;
  blurb: string;
};

export const PROVIDERS: Provider[] = [
  {
    // 2.5 Flash is the quickest Gemini that reliably answers on the free tier; newer ones are the fallbacks
    id: "gemini", name: "Google Gemini", protocol: "gemini", base: "https://generativelanguage.googleapis.com/v1beta",
    audio: true, model: "gemini-2.5-flash", env: "GEMINI_API_KEY", keyUrl: "https://aistudio.google.com/apikey",
    suggestions: ["gemini-2.5-flash", "gemini-flash-latest", "gemini-3.5-flash", "gemini-flash-lite-latest"],
    blurb: "Hears you directly and is great at pointing at things on the page. Has a free tier.",
  },
  {
    id: "anthropic", name: "Anthropic Claude", protocol: "anthropic", base: "https://api.anthropic.com",
    model: "claude-opus-5-5", env: "ANTHROPIC_API_KEY", keyUrl: "https://console.anthropic.com/settings/keys",
    suggestions: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
    blurb: "Very strong at explaining the why. Needs a transcription service for voice.",
  },
  {
    id: "openai", name: "OpenAI", protocol: "openai", base: "https://api.openai.com/v1",
    model: "gpt-5.6-sol", stt: "gpt-4o-mini-transcribe", env: "OPENAI_API_KEY", keyUrl: "https://platform.openai.com/api-keys",
    suggestions: ["gpt-6.2-sol", "gpt-6.2-astra", "gpt-5.6-sol"],
    blurb: "GPT models. Transcribes your voice with its own speech model.",
  },
  {
    id: "openrouter", name: "OpenRouter", protocol: "openai", base: "https://openrouter.ai/api/v1",
    model: "openrouter/auto", env: "OPENROUTER_API_KEY", keyUrl: "https://openrouter.ai/keys",
    suggestions: ["openrouter/auto", "google/gemini-2.5-flash", "anthropic/claude-sonnet-5-5"],
    blurb: "One key for hundreds of models from every big lab.",
  },
  {
    id: "groq", name: "Groq", protocol: "openai", base: "https://api.groq.com/openai/v1",
    model: "meta-llama/llama-4-scout-17b-16e-instruct", stt: "whisper-large-v3-turbo", env: "GROQ_API_KEY", keyUrl: "https://console.groq.com/keys",
    suggestions: ["meta-llama/llama-4-scout-17b-16e-instruct", "meta-llama/llama-4-maverick-17b-128e-instruct"],
    blurb: "Very fast open models, plus near-instant Whisper transcription.",
  },
  {
    id: "xai", name: "xAI Grok", protocol: "openai", base: "https://api.x.ai/v1",
    model: "grok-4.6", env: "XAI_API_KEY", keyUrl: "https://console.x.ai",
    suggestions: ["grok-4.6", "grok-4.3"],
    blurb: "Grok models with image input.",
  },
  {
    id: "mistral", name: "Mistral", protocol: "openai", base: "https://api.mistral.ai/v1",
    model: "mistral-medium-latest", env: "MISTRAL_API_KEY", keyUrl: "https://console.mistral.ai/api-keys",
    suggestions: ["mistral-medium-latest", "mistral-small-latest", "pixtral-large-latest"],
    blurb: "European models with vision.",
  },
  {
    id: "ollama", name: "Ollama (on this computer)", protocol: "openai", base: "http://localhost:11434/v1", local: true,
    model: "gemma3:4b", suggestions: ["gemma3:4b", "gemma3:12b", "qwen2.5vl:7b", "llama3.2-vision"],
    blurb: "Free and private: runs a model on your own machine. Pick one that can see images.",
  },
  {
    id: "lmstudio", name: "LM Studio (on this computer)", protocol: "openai", base: "http://localhost:1234/v1", local: true,
    model: "", suggestions: [],
    blurb: "Free and private. Start LM Studio's local server and load a vision model.",
  },
  {
    id: "custom", name: "Other (OpenAI-compatible)", protocol: "openai", base: "", local: true,
    model: "", suggestions: [],
    blurb: "Any server that speaks the OpenAI chat API: vLLM, LocalAI, Jan, Together, your company's gateway…",
  },
];

export const providerById = (id: string): Provider => PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[0];
