# NEQTRA AI — Open-Source Telephony & Voice AI License & Compatibility Verification

**Verified Date:** 2026-12-19  
**Local Dev Host:** macOS Apple Silicon (`arm64`), Docker `28.1.1`, Node `v22.21.1`  
**Target Production Host:** Hostinger VPS (`linux/amd64`) + Coolify

---

## 1. Component License & Version Matrix

| Component | Repository | Target Pinned Version | SPDX License | Commercial SaaS Use | Integration Boundary |
| --- | --- | --- | --- | --- | --- |
| **Asterisk** | `asterisk/asterisk` | `22.x LTS` (pin exact image digest in Stage 2) | **GPL-2.0-only** | Permitted as isolated network service | Runs in its own Docker container; NEQTRA API communicates strictly over HTTP/WebSocket ARI (no in-process linking). |
| **SIP.js** | `onsip/SIP.js` | `^0.21.2` | **MIT** | Fully permitted | Frontend npm dependency in `apps/web`. |
| **Dograh AI** | `dograh-hq/dograh` | Pin tested release tag in Stage 5 | **BSD-2-Clause** | Fully permitted | Runs as isolated Docker service; connects to Asterisk via ARI Stasis + WebSocket media. |
| **coturn** | `coturn/coturn` | `4.6.x` (`coturn/coturn:4.6.2`) | **BSD-3-Clause** | Fully permitted | Isolated STUN/TURN container with time-limited HMAC REST credentials. |
| **faster-whisper** | `SYSTRAN/faster-whisper` | `1.1.x` | **MIT** | Fully permitted | Isolated Python worker container consuming BullMQ/HTTP transcription jobs. |
| **OpenAI Whisper** | `openai/whisper` | `20240930+` (model weights via faster-whisper) | **MIT** | Fully permitted | Base/small/medium/large-v3 Whisper weights are MIT-licensed. |
| **Ollama** | `ollama/ollama` | `0.5.x+` (optional local LLM) | **MIT** *(runtime)* | **Check per-model weights** | Ollama engine is MIT, but individual model weights (e.g., Llama Community License, Apache-2.0 Qwen/Mistral) carry separate terms. |
| **Piper TTS** | `rhasspy/piper` | `1.2.x` (optional local TTS) | **GPL-3.0-or-later** *(engine)* | Permitted only as isolated service; **verify each voice model** | Must run in a separate container behind HTTP API (never linked into Node.js). Individual ONNX voice models vary (MIT, CC-BY, CC-BY-NC); **non-commercial (`NC`) voices must be blocked**. |
| **libphonenumber-js** | `catamphetamine/libphonenumber-js` | `^1.11.x` | **MIT** | Fully permitted | Used in API & Web for E.164 phone parsing, validation, and country/timezone inference. |
| **MinIO** *(local S3)* | `minio/minio` | Pin release tag for local dev only | **AGPL-3.0-only** | Dev-only; use S3/R2/Backblaze in prod | Local dev object storage only. Production uses standard S3 API (`@aws-sdk/client-s3`, Apache-2.0). |

---

## 2. Architecture & Docker Compatibility Notes (ARM64 Dev vs AMD64 Prod)

1. **Apple Silicon (`arm64`) Local Development**:
   - `coturn/coturn` and `ollama/ollama` publish native `linux/arm64` images.
   - Official/community Asterisk 22 LTS images (`andrius/asterisk` or custom Debian Bookworm `Dockerfile` compiling Asterisk 22 LTS from source with `chan_websocket` + `res_pjsip` + `res_ari` + `codec_opus`) should be built natively for both `linux/arm64` and `linux/amd64` so local Mac dev avoids slow Rosetta emulation for real-time RTP audio.
   - `faster-whisper` on CPU (`int8` quantization) works well for **post-call asynchronous transcription** (Stage 6). Real-time sub-second conversational STT/TTS on CPU-only servers must be benchmarked in Stage 5 before claiming production real-time quality; GPU or cloud STT/TTS providers remain configurable options.
2. **License Compliance Guardrails**:
   - Never link GPLv2 (`Asterisk`) or GPLv3 (`Piper`) libraries into NEQTRA's Node.js/TypeScript codebase; maintain strict process + network API isolation.
   - Maintain a strict allowlist of commercially licensed Piper voice models and Ollama weights (reject any `CC-BY-NC` or non-commercial artifacts).
   - Retain all MIT/BSD copyright notices in bundled frontend dependencies (`SIP.js`, `libphonenumber-js`).
