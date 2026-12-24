import { getLiveVoiceStatus } from "@t3tools/client-runtime/voice-input";
import {
  DEFAULT_LIVE_VOICE_MODEL,
  DEFAULT_OPENAI_LIVE_VOICE_MODEL,
  EnvironmentId,
  LIVE_VOICE_PROVIDERS,
  type LiveVoiceAvailability,
  type LiveVoiceDestination,
  type LiveVoiceProvider,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import type { Msg } from "gt-react";
import { T, msg, useGT, useMessages } from "gt-react";
import { useEffect, useState } from "react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { useEnvironments } from "../../state/environments";
import { usePreparedConnection } from "../../state/session";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { runEnvironmentSpeech } from "../../speech/runEnvironmentSpeech";
import {
  VOICES as GOOGLE_VOICES,
} from "@t3tools/live-voice-google/client";
import { VOICES as OPENAI_VOICES } from "@t3tools/live-voice-openai/client";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  Select,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../ui/select";
import { Switch } from "../ui/switch";
import { LiveVoiceConfiguration } from "./LiveVoiceConfiguration";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { VoiceBotsSettingsSection } from "./VoiceBotsSettingsSection";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";

const OFF = "off";
const DEFAULT_VOICE = "__default__";
const DEFAULT_MODEL = "__default__";

const OPENAI_MODELS = [
  DEFAULT_OPENAI_LIVE_VOICE_MODEL,
  "gpt-realtime-1.5",
  "gpt-realtime-2.1-mini",
] as const;

function destinationValue(destination: LiveVoiceDestination): string {
  return destination.kind === "off" ? OFF : `${destination.kind}:${destination.environmentId}`;
}

function parseDestination(value: string): LiveVoiceDestination | null {
  if (value === OFF) return { kind: "off" };
  const separator = value.indexOf(":");
  if (separator === -1) return null;
  const kind = value.slice(0, separator);
  const environmentId = value.slice(separator + 1);
  if ((kind !== "google" && kind !== "openai") || environmentId.length === 0) return null;
  return { kind, environmentId: EnvironmentId.make(environmentId) };
}

function providerLabel(provider: LiveVoiceProvider, gt: ReturnType<typeof useGT>): string {
  return provider === "google" ? gt`Google Gemini Live` : gt`OpenAI Realtime`;
}

function providerCompany(provider: LiveVoiceProvider, m: ReturnType<typeof useMessages>): string {
  return provider === "google" ? m(msg`Google`) : m(msg`OpenAI`);
}

function voicesFor(provider: LiveVoiceProvider): ReadonlyArray<readonly [string, Msg]> {
  return (provider === "google" ? GOOGLE_VOICES : OPENAI_VOICES) as unknown as ReadonlyArray<
    readonly [string, Msg]
  >;
}

/** Live voice is a realtime conversation, not dictation: it has its own destination. */
export function LiveVoiceSettingsSection() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const settings = useClientSettings();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const destination = settings.liveVoiceDestination;
  const provider = destination.kind === "off" ? null : destination.kind;
  const environmentId = destination.kind === "off" ? null : destination.environmentId;
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<LiveVoiceAvailability | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads live availability from the selected environment's server
  useEffect(() => {
    let cancelled = false;
    // oxlint-disable-next-line react/set-state-in-effect -- clears the previous environment's status before its RPC resolves
    setStatus(null);
    if (prepared && provider) {
      void runEnvironmentSpeech(getLiveVoiceStatus(prepared, provider))
        .then((next) => {
          if (!cancelled) setStatus(next);
        })
        .catch(() => {
          if (!cancelled) setStatus(null);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [prepared, provider]);

  const setDestination = (next: LiveVoiceDestination) => {
    void updateClientSettings({ liveVoiceDestination: next });
  };
  const value = destinationValue(destination);
  const environment = environmentId
    ? environments.find((item) => item.environmentId === environmentId)
    : undefined;
  const company = provider ? providerCompany(provider, m) : null;
  const statusLabel =
    status === null
      ? environmentId
        ? gt`Checking availability…`
        : gt`Choose an environment to connect this provider.`
      : status.available
        ? m(
            msg`Available (${{ model: status.model.replace(/^models\//, "") }})`,
          )
        : status.reason === "no_api_key"
          ? m(
              msg`Add a ${{ provider: company ?? "" }} API key on this environment.`,
            )
          : m(
              msg`${{ provider: company ?? "" }} live voice is unavailable: ${{ reason: status.reason }}`,
            );
  const botVisionEnabled = settings.botVisionEnabled;
  const botsEnvironmentId = environmentId ?? primaryEnvironmentId;
  const providerVoices = provider ? voicesFor(provider) : [];
  const voiceSetting = provider === "openai" ? settings.liveVoiceOpenAiVoice : settings.liveVoiceVoice;

  return (
    <>
      <SettingsSection id="live-voice" title={gt`Live voice`}>
        <SettingsRow
          {...setting("live-voice-destination")}
          title={gt`Talk with`}
          description={gt`A realtime spoken conversation. Separate from dictation above.`}
          control={
            <div className="flex min-w-0 items-center gap-1.5">
              <Select
                value={value}
                onValueChange={(next) => {
                  if (!next) return;
                  setPending(false);
                  const parsed = parseDestination(next);
                  if (parsed) setDestination(parsed);
                }}
              >
                <SelectTrigger size="sm" aria-label={gt`Talk with`} className="max-w-72">
                  <SelectValue>
                    {destination.kind === "off"
                      ? gt`Off`
                      : `${providerLabel(destination.kind, gt)} · ${
                          environments.find(
                            (item) => item.environmentId === destination.environmentId,
                          )?.label ?? gt`unavailable environment`
                        }`}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end">
                  <SelectItem value={OFF}>
                    <T>Off</T>
                  </SelectItem>
                  {LIVE_VOICE_PROVIDERS.map((option) => (
                    <SelectGroup key={option}>
                      <SelectGroupLabel>{providerLabel(option, gt)}</SelectGroupLabel>
                      {environments.map((item) => (
                        <SelectItem
                          key={`${option}:${item.environmentId}`}
                          value={`${option}:${item.environmentId}`}
                        >
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ))}
                </SelectPopup>
              </Select>
              {provider && environmentId ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setPending(true)}
                  aria-label={m(msg`Manage ${{ company: company ?? "" }} Live key`)}
                >
                  <T>Manage key</T>
                </Button>
              ) : null}
            </div>
          }
        />
        {provider ? (
          <>
            <SettingsRow
              title={gt`Availability`}
              description={statusLabel}
              control={
                <span className="text-sm text-muted-foreground">
                  {status?.available ? gt`Ready` : gt`Not ready`}
                </span>
              }
            />
            <SettingsRow
              {...setting("live-voice-voice")}
              title={gt`Voice`}
              description={m(
                msg`The voice ${{ provider: company ?? "" }} speaks with. Applies to the next conversation.`,
              )}
              control={
                <Select
                  value={voiceSetting || DEFAULT_VOICE}
                  onValueChange={(next) => {
                    if (next === undefined || next === null) return;
                    const value = next === DEFAULT_VOICE ? "" : next;
                    void updateClientSettings(
                      provider === "openai"
                        ? { liveVoiceOpenAiVoice: value }
                        : { liveVoiceVoice: value },
                    );
                  }}
                >
                  <SelectTrigger size="sm" aria-label={gt`Voice`} className="max-w-56">
                    <SelectValue>
                      {voiceSetting || m(msg`Provider default`)}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end">
                    <SelectItem value={DEFAULT_VOICE}>{m(msg`Provider default`)}</SelectItem>
                    {providerVoices.map(([voice, style]) => (
                      <SelectItem key={voice} value={voice}>
                        {voice} · {m(style)}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              }
            />
            {provider === "openai" && environmentId ? (
              <OpenAiModelRow environmentId={environmentId} />
            ) : null}
            {provider === "google" && environmentId ? (
              <GoogleModelRow environmentId={environmentId} />
            ) : null}
            {provider === "google" ? (
              <SettingsRow
                title={gt`Web lookups`}
                description={gt`Google Search answers quick facts directly and has its own quota on your key.`}
                control={
                  <Select
                    value={settings.liveVoiceSearchMode}
                    onValueChange={(next) => {
                      if (next === "automatic" || next === "google" || next === "off")
                        void updateClientSettings({ liveVoiceSearchMode: next });
                    }}
                  >
                    <SelectTrigger size="sm" aria-label={gt`Web lookups`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectPopup align="end">
                      <SelectItem value="automatic">{gt`Automatic`}</SelectItem>
                      <SelectItem value="google">{gt`Google Search`}</SelectItem>
                      <SelectItem value="off">{gt`Off`}</SelectItem>
                    </SelectPopup>
                  </Select>
                }
              />
            ) : null}
            <SettingsRow
              {...setting("live-voice-talk-over-speaker")}
              title={gt`Talk over it on the speaker`}
              description={m(
                msg`Experimental. Keeps the microphone open while ${{ provider: company ?? "" }} speaks, using your device’s echo cancellation. Turn off if it keeps interrupting itself.`,
              )}
              control={
                <Switch
                  aria-label={gt`Talk over it on the speaker`}
                  checked={settings.liveVoiceTalkOverSpeaker}
                  onCheckedChange={(checked) =>
                    void updateClientSettings({ liveVoiceTalkOverSpeaker: checked })
                  }
                />
              }
            />
            <SettingsRow
              title={gt`Ask before sending`}
              description={m(
                msg`${{ provider: company ?? "" }} tells you what it will send to T3 and waits for your OK.`,
              )}
              control={
                <Switch
                  aria-label={gt`Ask before sending`}
                  checked={settings.liveVoiceAskFirst}
                  onCheckedChange={(checked) =>
                    void updateClientSettings({ liveVoiceAskFirst: checked })
                  }
                />
              }
            />
            <SettingsRow
              title={gt`Greeting`}
              description={gt`What it says when a call connects. Blank uses its own words. An active bot can override this.`}
              control={
                <Input
                  key={settings.liveVoiceGreeting}
                  defaultValue={settings.liveVoiceGreeting}
                  maxLength={200}
                  aria-label={gt`Greeting`}
                  onBlur={(event) => {
                    const next = event.target.value.trim();
                    if (next !== settings.liveVoiceGreeting)
                      void updateClientSettings({ liveVoiceGreeting: next });
                  }}
                />
              }
            />
          </>
        ) : null}
        <SettingsRow
          {...setting("live-voice-bot-vision")}
          title={gt`Show environment image during call (experimental)`}
          description={gt`Streams the active preview tab into a floating mini-player, with picture-in-picture.`}
          control={
            <Switch
              aria-label={gt`Show environment image during call (experimental)`}
              checked={botVisionEnabled}
              onCheckedChange={(checked) =>
                void updateClientSettings({ botVisionEnabled: checked })
              }
            />
          }
        />
      </SettingsSection>
      <VoiceBotsSettingsSection environmentId={botsEnvironmentId} />
      {pending && provider && environment ? (
        <LiveVoiceConfiguration
          environment={environment}
          provider={provider}
          active={status?.available === true}
          close={() => setPending(false)}
          onEnable={() => undefined}
        />
      ) : null}
    </>
  );
}

function OpenAiModelRow({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const settings = useEnvironmentSettings(environmentId);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const value = settings.liveVoiceOpenAiModel ?? DEFAULT_MODEL;
  return (
    <SettingsRow
      title={gt`OpenAI model`}
      description={gt`The Realtime model used for the next OpenAI call. Saved on this environment.`}
      control={
        <Select
          value={value}
          onValueChange={(next) => {
            if (next === undefined || next === null) return;
            updateSettings({
              liveVoiceOpenAiModel: next === DEFAULT_MODEL ? null : next,
            });
          }}
        >
          <SelectTrigger size="sm" aria-label={gt`OpenAI model`} className="max-w-56">
            <SelectValue>
              {settings.liveVoiceOpenAiModel ?? `${DEFAULT_OPENAI_LIVE_VOICE_MODEL} (default)`}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end">
            <SelectItem value={DEFAULT_MODEL}>
              {DEFAULT_OPENAI_LIVE_VOICE_MODEL} (default)
            </SelectItem>
            {OPENAI_MODELS.filter((model) => model !== DEFAULT_OPENAI_LIVE_VOICE_MODEL).map(
              (model) => (
                <SelectItem key={model} value={model}>
                  {model}
                </SelectItem>
              ),
            )}
          </SelectPopup>
        </Select>
      }
    />
  );
}

function GoogleModelRow({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const settings = useEnvironmentSettings(environmentId);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  return (
    <SettingsRow
      title={gt`Google model`}
      description={gt`The Gemini Live model used for the next Google call. Blank uses the server default.`}
      control={
        <Input
          key={settings.liveVoiceModel ?? ""}
          defaultValue={settings.liveVoiceModel ?? ""}
          maxLength={160}
          aria-label={gt`Google model`}
          placeholder={DEFAULT_LIVE_VOICE_MODEL}
          onBlur={(event) => {
            const next = event.target.value.trim();
            if (next !== (settings.liveVoiceModel ?? "")) {
              updateSettings({ liveVoiceModel: next.length > 0 ? next : null });
            }
          }}
        />
      }
    />
  );
}
