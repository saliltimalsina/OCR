/**
 * Which model, on whose credentials.
 *
 * Shared by every route that talks to a model, because the credential rules are a property
 * of this project rather than of any one feature: a second copy of them drifts, and the
 * failure it produces — "reading works but Ask Bill says it isn't switched on" — is
 * indistinguishable from a bug in the feature.
 *
 * **Two credential routes**, because the cheapest option here isn't the default one.
 *
 * **Google AI Studio** (`GOOGLE_GENERATIVE_AI_API_KEY`) is tried first: its free tier needs
 * no card and no Vercel account, which matters a great deal on a product with no budget.
 * That is deliberate direct-provider wiring, not an accident.
 *
 * **AI Gateway** (`AI_GATEWAY_API_KEY`, or OIDC on Vercel) is the fallback: a plain
 * `provider/model` string gets provider failover and cost tracking without an SDK per vendor.
 *
 * **Floating aliases, not pinned versions.** A pinned `gemini-2.5-flash` broke once with "no
 * longer available to new users" — Google retires model IDs for new projects, so a pin that
 * works today silently stops working for anyone who signs up later.
 */

import { google } from '@ai-sdk/google';
import type { LanguageModel } from 'ai';

export interface ResolvedModel {
  model: LanguageModel;
  /** For the response body and the logs: which provider and which alias answered. */
  name: string;
}

export interface ModelChoice {
  /** `provider/model` string, used when the gateway holds the credentials. */
  gateway: string;
  /** Bare model ID, used when an AI Studio key is present. */
  google: string;
  /**
   * Try a named model instead. Development only, and only on an AI Studio key.
   *
   * Free-tier quota is per model rather than per key, so "we are out of requests" is a
   * statement about one model, and finding that out needs the ability to ask a different one
   * without a server restart. In production an endpoint that lets a caller name the model is
   * an endpoint that lets a caller pick the expensive one.
   */
  override?: string;
}

export function resolveModel(choice: ModelChoice): ResolvedModel | null {
  const { gateway, google: googleModel, override } = choice;

  if (override && process.env.NODE_ENV !== 'production' && process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    return { model: google(override), name: `google-ai-studio/${override}` };
  }

  if (process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    return { model: google(googleModel), name: `google-ai-studio/${googleModel}` };
  }
  if (process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN) {
    return { model: gateway, name: `gateway/${gateway}` };
  }
  return null;
}

/** The line shown when nothing is configured. One place, so both routes say the same thing. */
export const NOT_CONFIGURED_DETAIL =
  'Set GOOGLE_GENERATIVE_AI_API_KEY (free, no card — aistudio.google.com/apikey) or AI_GATEWAY_API_KEY in .env.local.';
