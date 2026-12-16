import { getLiveVoiceStatus } from "@t3tools/client-runtime/voice-input";
import {
  EnvironmentId,
  LIVE_VOICE_LABELS,
  type LiveVoiceAvailability,
  type LiveVoiceDestination,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useEffect, useState } from "react";
import { msg, T, useGT, useMessages } from "gt-react";
import { m } from "~/i18n/messages";

import { runEnvironmentSpeech } from "../../speech/runEnvironmentSpeech";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { useEnvironments } from "../../state/environments";
import { usePreparedConnection } from "../../state/session";
import { VOICES } from "@t3tools/live-voice-google/client";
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
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { LiveVoiceConfiguration } from "./LiveVoiceConfiguration";

const OFF = "off";
const DEFAULT_VOICE = "__default__";

/** Live voice is a realtime conversation, not dictation: it has its own destination. */
export function LiveVoiceSettingsSection() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const messages = useMessages();
  const settings = useClientSettings();
  const { environments } = useEnvironments();
  const destination = settings.liveVoiceDestination;
  const environmentId = destination.kind === "google" ? destination.environmentId : null;
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<LiveVoiceAvailability | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads Live availability from the selected environment's server
  useEffect(() => {
    let cancelled = false;
    // oxlint-disable-next-line react/set-state-in-effect -- clears the previous environment's status before its RPC resolves
    setStatus(null);
    if (prepared) {
      void runEnvironmentSpeech(getLiveVoiceStatus(prepared))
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
  }, [prepared]);

  const setDestination = (next: LiveVoiceDestination) => {
    void updateClientSettings({ liveVoiceDestination: next });
  };
  const value = environmentId ?? OFF;
  const statusLabel =
    status === null
      ? gt("Checking availability…")
      : status.available
        ? gt("Available ({model})", { model: status.model.replace(/^models\//, "") })
        : status.reason === "no_api_key"
          ? gt("Add a Google API key on this environment.")
          : gt("Google Live is unavailable: {reason}", { reason: status.reason });

  return (
    <SettingsSection id="live-voice" title={gt("Live voice")}>
      <SettingsRow
        {...setting("live-voice-destination")}
        title={gt("Talk with")}
        description={gt("A realtime spoken conversation. Separate from dictation above.")}
        control={
          <div className="flex min-w-0 items-center gap-1.5">
            <Select
              value={value}
              onValueChange={(next) => {
                if (!next) return;
                if (next === OFF) {
                  setDestination({ kind: "off" });
                  return;
                }
                setDestination({ kind: "google", environmentId: EnvironmentId.make(next) });
              }}
            >
              <SelectTrigger size="sm" aria-label={gt("Talk with")} className="max-w-72">
                <SelectValue>
                  {destination.kind === "google"
                    ? `${LIVE_VOICE_LABELS.google} · ${
                        environments.find(
                          (environment) => environment.environmentId === environmentId,
                        )?.label ?? gt("unavailable environment")
                      }`
                    : gt("Off")}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end">
                <SelectItem value={OFF}>
                  <T>Off</T>
                </SelectItem>
                <SelectGroup>
                  <SelectGroupLabel>
                    <T>Google Gemini Live</T>
                  </SelectGroupLabel>
                  {environments.map((environment) => (
                    <SelectItem key={environment.environmentId} value={environment.environmentId}>
                      {environment.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectPopup>
            </Select>
            {destination.kind === "google" && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setPending(true)}
                aria-label={gt("Manage Google Live key")}
              >
                <T>Manage key</T>
              </Button>
            )}
          </div>
        }
      />
      {destination.kind === "google" ? (
        <>
          <SettingsRow
            title={gt("Availability")}
            description={statusLabel}
            control={
              <span className="text-sm text-muted-foreground">
                {status?.available ? gt("Ready") : gt("Not ready")}
              </span>
            }
          />
          <SettingsRow
            {...setting("live-voice-voice")}
            title={gt("Voice")}
            description={gt("The voice Gemini speaks with. Applies to the next conversation.")}
            control={
              <Select
                value={settings.liveVoiceVoice || DEFAULT_VOICE}
                onValueChange={(next) => {
                  if (next !== undefined)
                    void updateClientSettings({
                      liveVoiceVoice:
                        next === DEFAULT_VOICE || next === null || next === undefined ? "" : next,
                    });
                }}
              >
                <SelectTrigger size="sm" aria-label={gt("Voice") ?? ""} className="max-w-56">
                  <SelectValue>{settings.liveVoiceVoice || m(msg("Gemini default"))}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end">
                  <SelectItem value={DEFAULT_VOICE}>{gt("Gemini default")}</SelectItem>
                  {VOICES.map(([voice, style]) => (
                    <SelectItem key={voice} value={voice}>
                      {voice} · {messages(style)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            }
          />
          <SettingsRow
            title={gt("Web lookups")}
            description={gt(
              "Google Search answers quick facts directly and has its own quota on your key.",
            )}
            control={
              <Select
                value={settings.liveVoiceSearchMode}
                onValueChange={(next) => {
                  if (next === "automatic" || next === "google" || next === "off")
                    void updateClientSettings({ liveVoiceSearchMode: next });
                }}
              >
                <SelectTrigger size="sm" aria-label={gt("Web lookups")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup align="end">
                  <SelectItem value="automatic">{gt("Automatic")}</SelectItem>
                  <SelectItem value="google">{gt("Google Search")}</SelectItem>
                  <SelectItem value="off">{gt("Off")}</SelectItem>
                </SelectPopup>
              </Select>
            }
          />
          <SettingsRow
            {...setting("live-voice-talk-over-speaker")}
            title={gt("Talk over it on the speaker")}
            description={gt(
              "Experimental. Keeps the microphone open while Gemini speaks, using your device’s echo cancellation. Turn off if it keeps interrupting itself.",
            )}
            control={
              <Switch
                aria-label={gt("Talk over it on the speaker")}
                checked={settings.liveVoiceTalkOverSpeaker}
                onCheckedChange={(checked) =>
                  void updateClientSettings({ liveVoiceTalkOverSpeaker: checked })
                }
              />
            }
          />
          <SettingsRow
            title={gt("Ask before sending")}
            description={gt("Gemini tells you what it will send to T3 and waits for your OK.")}
            control={
              <Switch
                aria-label={gt("Ask before sending")}
                checked={settings.liveVoiceAskFirst}
                onCheckedChange={(checked) =>
                  void updateClientSettings({ liveVoiceAskFirst: checked })
                }
              />
            }
          />
          <SettingsRow
            title={gt("Greeting")}
            description={gt("What Gemini says when a call connects. Blank uses its own words.")}
            control={
              <Input
                key={settings.liveVoiceGreeting}
                defaultValue={settings.liveVoiceGreeting}
                maxLength={200}
                aria-label={gt("Greeting")}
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
      {pending &&
        destination.kind === "google" &&
        (() => {
          const environment = environments.find((item) => item.environmentId === environmentId);
          return environment ? (
            <LiveVoiceConfiguration
              environment={environment}
              active={status?.available === true}
              close={() => setPending(false)}
              onEnable={() => undefined}
            />
          ) : null;
        })()}
    </SettingsSection>
  );
}
