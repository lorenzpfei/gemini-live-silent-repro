# gemini-live-silent-repro

Minimal reproduction of a Gemini Live API bug where a function response with `scheduling: "SILENT"` to a `NON_BLOCKING` function call does not stay silent. When the model emits the call while speaking or right after its spoken question, it starts another turn without any user input (repeating the question, moving on to the next question, or answering its own question). The repository contains a single script (`repro.mjs`) and `package.json` with `@google/genai` 2.27.0 pinned.

## Expected vs Actual

- **Expected:** When a `NON_BLOCKING` function call receives a response with `scheduling: "SILENT"`, the model stays silent and waits for user input once its current turn finishes.
- **Actual:** When `mark_question(id)` is called during speech or right after the spoken question, the model starts a new turn without any user input. When the call is emitted before the model starts speaking, the turn ends normally.

## How to run

Requires Node.js 20 or newer and a Gemini API key.

```bash
npm install
GEMINI_API_KEY=... node repro.mjs
```

The script opens a Live session on the Gemini API (`apiVersion` `v1beta`) with audio output, voice `Charon`, output audio transcription, and automatic activity detection (`END_SENSITIVITY_LOW`, `silenceDurationMs` `1200`). The system instruction sets up the model as the host of a spoken general-knowledge quiz: ask one question at a time, call `mark_question(id)` immediately before asking a question, briefly acknowledge the previous answer before each new question, and never answer itself. Every function call gets an immediate `{ result: "ok", scheduling: "SILENT" }` response.

User input is simulated with text: after each agent turn that contains speech and ends with `turnComplete`, the script waits 2 seconds and sends a short reply via `sendRealtimeInput({ text })`. If the agent starts speaking again before that reply is sent, the script prints `!! agent started a new turn without any user input` and counts it. At the end, it prints how many runs had unprompted turns.

## Options

- `--model=gemini-4-live` (default) or `--model=gemini-3.8-live`
- `--runs=3` (default)
- `--seconds=90` (default, length of each run)
- `--blocking`: declares the function with `behavior: BLOCKING` and responds without `scheduling`, for comparison

## Example output

Excerpt from a `gemini-4-live` run:

```text
22.8s AGENT: No problem. Here is
22.8s TOOL mark_question {"id":"q3"}
27.1s AGENT: the next one: Who wrote the play Romeo and Juliet?
27.5s !! agent started a new turn without any user input
31.9s AGENT: No problem. Here is the next one: Who wrote the play Romeo and Juliet?
```

## Results

Measured on 2026-12-03, 5 runs per model, 90 seconds each:

- `gemini-4-live`: 2 of 5 runs had unprompted agent turns (counts per run: 0, 4, 2, 0, 0). Typical pattern: the model says a filler like "No problem. Here is", calls `mark_question` mid-sentence, finishes the question, and then speaks the whole question again without user input.
- `gemini-3.8-live`: 5 of 5 runs had unprompted agent turns (4 unprompted turns in every run). Pattern: the model speaks the question first, calls `mark_question` after it, and after the `SILENT` response moves straight on to the next question without waiting.

Without the "briefly acknowledge the previous answer" instruction (3 runs each):

- `gemini-4-live`: 1 of 3 runs affected
- `gemini-3.8-live`: 0 of 3 runs affected

Forum thread: https://discuss.ai.google.dev/t/gemini-4-live-keeps-generating-after-silent-toolresponse-repeating-or-self-answering/208817
