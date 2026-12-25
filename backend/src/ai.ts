import { FakeAI } from "./ai-fake.ts";
import { GeminiAI } from "./ai-gemini.ts";
import type { AI } from "./ai-types.ts";
import { config } from "./config.ts";

export type { Part } from "./ai-types.ts";

export const ai: AI = config.provider === "fake" ? new FakeAI() : new GeminiAI();
