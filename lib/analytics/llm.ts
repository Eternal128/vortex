import "server-only";

import { randomUUID } from "node:crypto";
import { after } from "next/server";

import { getPostHogClient } from "@/lib/posthog-server";

/**
 * Every LLM call reports PostHog's `$ai_generation` event, so latency, token use, errors and which
 * model in a fallback chain answered are visible per feature. Prompts and outputs are never sent:
 * they can carry learner text, and the counts are what an operator needs.
 */

export type LlmFeature = "search_query" | "search_answer" | "plan_design" | "plan_pick" | "plan_quiz";

type ModelRef = string | { modelId: string; provider?: string };

export interface LlmTrace {
  feature: LlmFeature;
  model: ModelRef;
  /** Groups the calls of one search or one plan build. */
  traceId?: string;
  /** The learner, when known; server work is attributed to a shared id otherwise. */
  distinctId?: string;
  /** Position in a fallback chain (0 = first choice). */
  fallbackIndex?: number;
}

interface Usage {
  inputTokens?: number | undefined;
  outputTokens?: number | undefined;
}

export function newTraceId() {
  return randomUUID();
}

function modelName(model: ModelRef) {
  return typeof model === "string" ? model : model.modelId;
}

/** "groq.chat" → "groq"; the provider id carries the API surface after the dot. */
function providerName(model: ModelRef) {
  return (typeof model === "string" ? undefined : model.provider)?.split(".")[0] ?? "unknown";
}

/** Sends queued events once the response is finished; outside a request scope it flushes in place. */
function flushLater() {
  const posthog = getPostHogClient();
  if (!posthog) return;
  try {
    after(() => posthog.flush());
  } catch {
    void posthog.flush().catch(() => undefined);
  }
}

export function captureGeneration(trace: LlmTrace, outcome: { latencyMs: number; usage?: Usage; error?: unknown }) {
  const posthog = getPostHogClient();
  if (!posthog) return;
  try {
    posthog.capture({
      distinctId: trace.distinctId ?? "vortex-server",
      event: "$ai_generation",
      properties: {
        $ai_trace_id: trace.traceId,
        $ai_model: modelName(trace.model),
        $ai_provider: providerName(trace.model),
        $ai_latency: outcome.latencyMs / 1000,
        $ai_input_tokens: outcome.usage?.inputTokens,
        $ai_output_tokens: outcome.usage?.outputTokens,
        $ai_is_error: Boolean(outcome.error),
        // Only the class of failure, never the message: provider errors can echo request content.
        $ai_error: outcome.error ? (outcome.error instanceof Error ? outcome.error.name : "Error") : undefined,
        feature: trace.feature,
        fallback_index: trace.fallbackIndex ?? 0,
        ...(trace.distinctId ? {} : { $process_person_profile: false }),
      },
    });
    flushLater();
  } catch (error) {
    console.error("[analytics] failed to capture $ai_generation", error);
  }
}

/** Runs one LLM call and reports it, success or failure. The call's own result or error passes through. */
export async function traced<T extends { usage?: Usage }>(trace: LlmTrace, call: () => Promise<T>): Promise<T> {
  const startedAt = Date.now();
  try {
    const result = await call();
    captureGeneration(trace, { latencyMs: Date.now() - startedAt, usage: result.usage });
    return result;
  } catch (error) {
    captureGeneration(trace, { latencyMs: Date.now() - startedAt, error });
    throw error;
  }
}

/** A plain server-side event (plan builds, quota, quizzes), flushed after the response. */
export function captureServerEvent(event: string, distinctId: string | undefined, properties: Record<string, unknown>) {
  const posthog = getPostHogClient();
  if (!posthog) return;
  try {
    posthog.capture({
      distinctId: distinctId ?? "vortex-server",
      event,
      properties: { ...properties, ...(distinctId ? {} : { $process_person_profile: false }) },
    });
    flushLater();
  } catch (error) {
    console.error(`[analytics] failed to capture ${event}`, error);
  }
}
