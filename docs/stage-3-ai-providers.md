# Neqtra AI — Stage 3 AI Providers & Configuration Guide

## Supported Providers & Default Models
| Provider | Enum | Default Models | Endpoint |
|---|---|---|---|
| OpenAI | `OPENAI` | `gpt-6-luna`, `gpt-6.1-sol` | `https://api.openai.com/v1` |
| Google Gemini | `GEMINI` | `gemini-3.8-flash`, `gemini-3.5-flash-lite` | `https://generativelanguage.googleapis.com/v1beta` |
| Anthropic | `ANTHROPIC` | `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5` | `https://api.anthropic.com/v1` |
| Ollama (Local) | `OLLAMA` | `llama3.2` (any pulled local model) | `http://localhost:11434` |
| OpenAI-Compatible | `OPENAI_COMPATIBLE` | Custom model key | Custom `baseUrl` |

## Configuring API Keys
1. **Per-Organization (Recommended):** Open **AI Agents → Providers & Models** (`/app/agents`), select a provider, enter your API key, and click **Save Encrypted Provider**. Keys are encrypted with AES-256-GCM using `ENCRYPTION_KEY` before storage and are never returned to the frontend. Click **Test Connection** to verify live connectivity.
2. **Environment Fallback (Server-Side):** Set `OPENAI_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, or `OLLAMA_BASE_URL` in your server `.env` file (never commit `.env`).
