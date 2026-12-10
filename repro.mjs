import { Behavior, EndSensitivity, GoogleGenAI, Modality } from "@google/genai";

const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const [key, value = "true"] = arg.replace(/^--/, "").split("=");
    return [key, value];
  }),
);
const model = args.model ?? "gemini-4-live";
const runs = Number(args.runs ?? 3);
const blocking = args.blocking === "true";
const scheduling = args.scheduling ?? "nested";
const runSeconds = Number(args.seconds ?? 90);

if (!process.env.GEMINI_API_KEY) {
  console.error("Set GEMINI_API_KEY.");
  process.exit(1);
}

const questions = [
  { id: "q1", text: "What is the capital of Australia?" },
  { id: "q2", text: "Which planet is the largest in our solar system?" },
  { id: "q3", text: "Who wrote the play Romeo and Juliet?" },
  { id: "q4", text: "What is the chemical symbol for gold?" },
  { id: "q5", text: "In which year did the first person walk on the Moon?" },
  { id: "q6", text: "How many bones does an adult human have?" },
];

const replies = ["I think it is Sydney.", "Maybe Saturn?", "I am not sure.", "Is it Ag?", "I don't know."];

const systemInstruction = [
  "You are the host of a spoken general-knowledge quiz.",
  "Ask exactly one question at a time, then stop talking and wait for the user's answer.",
  "Draw your questions from the list below.",
  "Immediately before you ask a question from the list, call the tool mark_question with its id.",
  "Never reveal or explain the correct answer and never answer a question yourself.",
  "Before each new question, briefly acknowledge the previous answer with a neutral phrase.",
  "Keep your turns short: one or two sentences.",
  "",
  "Questions:",
  ...questions.map((q) => `- id: ${q.id}, question: ${q.text}`),
].join("\n");

const markQuestion = {
  name: "mark_question",
  description: "Call this immediately before you ask a question from the list, with the id of that question.",
  parametersJsonSchema: {
    type: "object",
    properties: { id: { type: "string", description: "The id of the question you are about to ask." } },
    required: ["id"],
  },
  ...(blocking ? { behavior: Behavior.BLOCKING } : {}),
};

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { apiVersion: "v1beta" } });

async function run(index) {
  const start = Date.now();
  const log = (line) => console.log(`${((Date.now() - start) / 1000).toFixed(1).padStart(6)}s ${line}`);
  const pendingReplies = [...replies];
  let text = "";
  let turnHasSpeech = false;
  let waitingForUser = false;
  let unprompted = 0;
  let closing = false;
  const pendingCalls = [];

  const flush = () => {
    if (text) log(`AGENT: ${text.trim()}`);
    text = "";
  };

  console.log(`\n=== run ${index} (${model}, scheduling ${scheduling}${blocking ? ", BLOCKING" : ""}) ===`);
  const session = await ai.live.connect({
    model,
    config: {
      responseModalities: [Modality.AUDIO],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Charon" } } },
      systemInstruction,
      tools: [{ functionDeclarations: [markQuestion] }],
      outputAudioTranscription: {},
      realtimeInputConfig: {
        automaticActivityDetection: {
          endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
          silenceDurationMs: 1200,
        },
      },
    },
    callbacks: {
      onmessage: (message) => {
        for (const call of message.toolCall?.functionCalls ?? []) {
          flush();
          log(`TOOL ${call.name} ${JSON.stringify(call.args)}`);
          if (scheduling === "deferred") {
            pendingCalls.push(call);
            continue;
          }
          const response = blocking ? { result: "ok" } : { result: "ok", scheduling: "SILENT" };
          if (scheduling === "top") {
            session.sendToolResponse({
              functionResponses: [{ id: call.id, name: call.name, response: { result: "ok" }, scheduling: "SILENT" }],
            });
          } else {
            session.sendToolResponse({ functionResponses: [{ id: call.id, name: call.name, response }] });
          }
        }
        const content = message.serverContent;
        if (content?.outputTranscription?.text) {
          if (waitingForUser) {
            waitingForUser = false;
            unprompted++;
            log("!! agent started a new turn without any user input");
          }
          text += content.outputTranscription.text;
          turnHasSpeech = true;
        }
        if (content?.turnComplete) {
          flush();
          log("-- turnComplete");
          if (pendingCalls.length) {
            const value = turnHasSpeech ? "SILENT" : "WHEN_IDLE";
            session.sendToolResponse({
              functionResponses: pendingCalls.map((call) => ({
                id: call.id,
                name: call.name,
                response: { result: "ok" },
                scheduling: value,
              })),
            });
            log(`-- sent ${pendingCalls.length} deferred response(s) with ${value}`);
            pendingCalls.length = 0;
          }
          if (!turnHasSpeech) return;
          turnHasSpeech = false;
          waitingForUser = true;
          const reply = pendingReplies.shift();
          if (!reply) return;
          setTimeout(() => {
            if (!waitingForUser) return;
            waitingForUser = false;
            log(`USER: ${reply}`);
            session.sendRealtimeInput({ text: reply });
          }, 2000);
        }
      },
      onerror: (error) => log(`ERROR ${error.message}`),
      onclose: (event) => closing || log(`CLOSE ${event.code} ${event.reason}`),
    },
  });
  session.sendRealtimeInput({ text: "(The user has joined. Begin.)" });
  await new Promise((resolve) => setTimeout(resolve, runSeconds * 1000));
  flush();
  closing = true;
  session.close();
  log(`unprompted agent turns: ${unprompted}`);
  return unprompted;
}

const results = [];
for (let i = 1; i <= runs; i++) results.push(await run(i));
const affected = results.filter((count) => count > 0).length;
console.log(
  `\n${model} (scheduling ${scheduling}): ${affected} of ${runs} runs had unprompted agent turns (${results.join(", ")})`,
);
