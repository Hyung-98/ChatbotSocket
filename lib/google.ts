import { GoogleGenAI } from "@google/genai";

if (!process.env.GEMINI_API_KEY) {
  throw new Error("Missing GEMINI_API_KEY environment variable");
}

export const gemini = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  // Lets end-to-end tests point the app at a local mock of the Gemini API (tests/e2e/mock-gemini.mjs).
  ...(process.env.GEMINI_BASE_URL ? { httpOptions: { baseUrl: process.env.GEMINI_BASE_URL } } : {}),
});

/**
 * Model used for chat replies and title generation. Defaults to a stable Flash-Lite
 * model: fast first token, no thinking tokens, and a free-tier quota separate from the
 * preview models. Override with GEMINI_MODEL (e.g. "gemini-3.8-flash") without a code change.
 */
export const GEMINI_MODEL = process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";
