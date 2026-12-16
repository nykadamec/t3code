import { LiveVoiceError } from "@t3tools/contracts";
import * as GoogleLive from "@t3tools/live-voice-google/server";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import * as ServerConfig from "../config.ts";
import { requireSettingsSecret } from "../secrets/settingsSecretValue.ts";
import * as ServerSettings from "../serverSettings.ts";

const unavailable = () => new LiveVoiceError({ provider: "google", reason: "unavailable" });

/**
 * Live voice settings live on the environment, but the model and API version
 * default to the server config (CLI flag or T3CODE_LIVE_VOICE_*), so a host
 * can pin a version without every client having to know it.
 */
export const settingsLayer = Layer.effect(
  GoogleLive.LiveVoiceSettings,
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    const config = yield* ServerConfig.ServerConfig;
    return GoogleLive.LiveVoiceSettings.of({
      credential: settings.getSettings.pipe(
        Effect.map((value) => value.liveVoiceCredentials.google),
        Effect.mapError(unavailable),
      ),
      resolution: settings.getSettings.pipe(
        Effect.map((value) => ({
          model: value.liveVoiceModel ?? config.liveVoiceModel,
          apiVersion: value.liveVoiceApiVersion ?? config.liveVoiceApiVersion,
        })),
        Effect.mapError(unavailable),
      ),
      setCredential: (key) =>
        settings
          .updateSettings({
            liveVoiceCredentials: { google: key === null ? "" : Redacted.value(key) },
          })
          .pipe(Effect.asVoid, Effect.mapError(unavailable)),
    });
  }),
);

export const secretsLayer = Layer.effect(
  GoogleLive.LiveVoiceSecrets,
  Effect.gen(function* () {
    const resolver = yield* SecretResolver.SecretResolver;
    return GoogleLive.LiveVoiceSecrets.of({
      resolve: (value) =>
        requireSettingsSecret(resolver, value).pipe(
          Effect.mapError(
            () => new LiveVoiceError({ provider: "google", reason: "unreadable-key" }),
          ),
        ),
    });
  }),
);

export const layer = GoogleLive.layer.pipe(
  Layer.provide(settingsLayer),
  Layer.provide(secretsLayer.pipe(Layer.provide(SecretResolver.layer))),
);
