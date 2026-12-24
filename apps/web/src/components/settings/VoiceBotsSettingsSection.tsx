import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  LIVE_VOICE_PROVIDERS,
  type LiveVoiceProvider,
  type VoiceBot,
} from "@t3tools/contracts";
import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { useId, useState } from "react";
import { T, msg, useGT, useMessages } from "gt-react";

import {
  useUpdateEnvironmentSettings,
  useEnvironmentSettings,
} from "../../hooks/useSettings";
import { useEnvironmentScope } from "../../state/session";
import {
  EMPTY_VOICE_BOT,
  VOICE_BOT_COLORS,
  voiceBotColor,
  voiceBotProviderLabel,
  voiceBotVoiceOptions,
} from "../../speech/voiceBots";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../ui/select";
import { Textarea } from "../ui/textarea";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const DEFAULT_VOICE = "__default__";

function newBotId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `bot-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function botProviderLabel(provider: LiveVoiceProvider, resolve: ReturnType<typeof useMessages>) {
  return provider === "google" ? resolve(msg`Google Gemini Live`) : resolve(msg`OpenAI Realtime`);
}

/** Stored voice personas shared through ServerSettings.voiceBots. */
export function VoiceBotsSettingsSection({
  environmentId,
}: {
  readonly environmentId: EnvironmentId | null;
}) {
  const gt = useGT();
  const setting = useSearchableSetting();
  const navigate = useNavigate();
  return (
    <SettingsSection id="voice-bots" title={gt`AI bots`}>
      <SettingsRow
        {...setting("voice-bots")}
        title={gt`Voice personas`}
        description={
          environmentId
            ? gt`Reusable personas with their own instructions, voice, and greeting. Shared with every client connected to this environment.`
            : gt`Pick a live-voice environment above to store and edit bots on it.`
        }
        control={
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void navigate({ to: "/bot-chat" })}
          >
            <T>Chat with a bot</T>
          </Button>
        }
      />
      {environmentId ? <VoiceBotsEnvironmentSection environmentId={environmentId} /> : null}
    </SettingsSection>
  );
}

function VoiceBotsEnvironmentSection({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const settings = useEnvironmentSettings(environmentId);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const [editing, setEditing] = useState<VoiceBot | "new" | null>(null);
  const bots = settings.voiceBots;
  const activeId = settings.activeVoiceBotId;

  const saveBot = (draft: VoiceBot) => {
    const now = new Date().toISOString();
    const existing = bots.find((bot) => bot.id === draft.id);
    const next: VoiceBot = {
      ...draft,
      name: draft.name.trim(),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    const nextBots = existing
      ? bots.map((bot) => (bot.id === draft.id ? next : bot))
      : [...bots, next];
    updateSettings({
      voiceBots: nextBots,
      ...(activeId ? {} : { activeVoiceBotId: next.id }),
    });
    setEditing(null);
  };

  const removeBot = (bot: VoiceBot) => {
    updateSettings({
      voiceBots: bots.filter((item) => item.id !== bot.id),
      ...(activeId === bot.id ? { activeVoiceBotId: "" } : {}),
    });
  };

  return (
    <>
      <SettingsRow
        title={gt`Active bot`}
        description={gt`The next call uses this persona. Its provider overrides the destination provider.`}
        control={
          <Select
            value={activeId || DEFAULT_VOICE}
            disabled={!canWrite}
            onValueChange={(next) => {
              if (next === undefined || next === null) return;
              updateSettings({ activeVoiceBotId: next === DEFAULT_VOICE ? "" : next });
            }}
          >
            <SelectTrigger size="sm" aria-label={gt`Active bot`} className="min-w-44 max-w-64">
              <SelectValue>{bots.find((bot) => bot.id === activeId)?.name ?? gt`No bot`}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end">
              <SelectItem value={DEFAULT_VOICE}>{gt`No bot`}</SelectItem>
              {bots.map((bot) => (
                <SelectItem key={bot.id} value={bot.id}>
                  {bot.name}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
      {bots.length === 0 ? (
        <SettingsRow
          title={gt`No bots yet`}
          description={gt`Create a bot for a consistent voice, role, and opening line on calls.`}
          control={
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!canWrite}
              onClick={() => setEditing("new")}
            >
              <PlusIcon className="size-3.5" />
              <T>New bot</T>
            </Button>
          }
        />
      ) : (
        <div className="flex flex-col gap-2 px-6 py-3">
          {bots.map((bot) => {
            const active = bot.id === activeId;
            return (
              <div
                key={bot.id}
                className="flex items-center gap-3 rounded-lg border border-border/60 px-3 py-2"
              >
                <span
                  aria-hidden="true"
                  className="size-7 shrink-0 rounded-full ring-2 ring-background"
                  style={{ backgroundColor: voiceBotColor(bot.color) }}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium">{bot.name}</span>
                    {active ? (
                      <span className="rounded-full bg-primary/12 px-2 py-0.5 text-[11px] font-medium text-primary">
                        <T>Active</T>
                      </span>
                    ) : null}
                  </div>
                  <div className="truncate text-xs text-muted-foreground">
                    {botProviderLabel(bot.provider, m)}
                    {bot.voice ? ` · ${bot.voice}` : ""}
                    {bot.description ? ` — ${bot.description}` : ""}
                  </div>
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant={active ? "secondary" : "ghost"}
                  disabled={!canWrite || active}
                  onClick={() => updateSettings({ activeVoiceBotId: bot.id })}
                >
                  {active ? <T>In use</T> : <T>Use</T>}
                </Button>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={m(msg`Edit ${{ name: bot.name }}`)}
                  disabled={!canWrite}
                  onClick={() => setEditing(bot)}
                >
                  <PencilIcon className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={m(msg`Delete ${{ name: bot.name }}`)}
                  disabled={!canWrite}
                  onClick={() => removeBot(bot)}
                >
                  <Trash2Icon className="size-3.5" />
                </Button>
              </div>
            );
          })}
          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!canWrite}
              onClick={() => setEditing("new")}
            >
              <PlusIcon className="size-3.5" />
              <T>New bot</T>
            </Button>
          </div>
        </div>
      )}
      {editing ? (
        <VoiceBotEditor
          key={editing === "new" ? "new" : editing.id}
          bot={editing === "new" ? null : editing}
          close={() => setEditing(null)}
          save={saveBot}
        />
      ) : null}
    </>
  );
}

function VoiceBotEditor({
  bot,
  close,
  save,
}: {
  readonly bot: VoiceBot | null;
  readonly close: () => void;
  readonly save: (bot: VoiceBot) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const nameId = useId();
  const descriptionId = useId();
  const instructionsId = useId();
  const greetingId = useId();
  const [draft, setDraft] = useState<VoiceBot>(
    bot ?? {
      ...EMPTY_VOICE_BOT,
      provider: "google",
    },
  );
  const update = (patch: Partial<VoiceBot>) => setDraft((current) => ({ ...current, ...patch }));
  const voices = voiceBotVoiceOptions(draft.provider);
  const canSave = draft.name.trim().length > 0;

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogPopup className="max-w-lg" showCloseButton>
        <DialogHeader>
          <DialogTitle>{bot ? m(msg`Edit bot`) : m(msg`New bot`)}</DialogTitle>
          <DialogDescription>
            {gt`Saved on this environment and shared with every client connected to it.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor={nameId}>{gt`Name`}</Label>
              <Input
                id={nameId}
                value={draft.name}
                maxLength={80}
                autoFocus
                placeholder={gt`e.g. Review Buddy`}
                onChange={(event) => update({ name: event.target.value })}
              />
            </div>
            <div className="grid gap-1.5">
              <Label>{gt`Color`}</Label>
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                {VOICE_BOT_COLORS.map((color) => (
                  <button
                    key={color.id}
                    type="button"
                    aria-label={color.id}
                    aria-pressed={draft.color === color.id}
                    className="size-6 rounded-full outline-none ring-offset-2 ring-offset-popover focus-visible:ring-2 focus-visible:ring-ring data-[selected=true]:ring-2 data-[selected=true]:ring-ring"
                    data-selected={draft.color === color.id}
                    style={{ backgroundColor: color.hex }}
                    onClick={() => update({ color: color.id })}
                  />
                ))}
              </div>
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={descriptionId}>{gt`Description`}</Label>
            <Input
              id={descriptionId}
              value={draft.description}
              maxLength={500}
              placeholder={gt`Short summary shown in the bot list`}
              onChange={(event) => update({ description: event.target.value })}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label>{gt`Provider`}</Label>
              <Select
                value={draft.provider}
                onValueChange={(next) => {
                  if (next === undefined || next === null) return;
                  if (next !== "google" && next !== "openai") return;
                  const nextVoices = voiceBotVoiceOptions(next);
                  update({
                    provider: next,
                    voice: nextVoices.some(([voice]) => voice === draft.voice) ? draft.voice : "",
                  });
                }}
              >
                <SelectTrigger size="sm" aria-label={gt`Provider`}>
                  <SelectValue>{botProviderLabel(draft.provider, m)}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {LIVE_VOICE_PROVIDERS.map((provider) => (
                    <SelectItem key={provider} value={provider}>
                      {botProviderLabel(provider, m)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label>{gt`Voice`}</Label>
              <Select
                value={draft.voice || DEFAULT_VOICE}
                onValueChange={(next) => {
                  if (next === undefined || next === null) return;
                  update({ voice: next === DEFAULT_VOICE ? "" : next });
                }}
              >
                <SelectTrigger size="sm" aria-label={gt`Voice`}>
                  <SelectValue>
                    {draft.voice || m(msg`Provider default`)}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value={DEFAULT_VOICE}>{gt`Provider default`}</SelectItem>
                  {voices.map(([voice, style]) => (
                    <SelectItem key={voice} value={voice}>
                      {voice} · {m(style)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={instructionsId}>{gt`Instructions`}</Label>
            <Textarea
              id={instructionsId}
              value={draft.instructions}
              maxLength={20_000}
              rows={5}
              placeholder={gt`How should this bot talk, and what should it help with?`}
              onChange={(event) => update({ instructions: event.target.value })}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={greetingId}>{gt`Greeting`}</Label>
            <Input
              id={greetingId}
              value={draft.greeting}
              maxLength={500}
              placeholder={gt`What it says when a call connects`}
              onChange={(event) => update({ greeting: event.target.value })}
            />
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button type="button" size="sm" variant="outline" onClick={close}>
            <T>Cancel</T>
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!canSave}
            onClick={() => {
              if (!canSave) return;
              save({
                ...draft,
                id: draft.id || newBotId(),
              });
            }}
          >
            {bot ? <T>Save bot</T> : <T>Create bot</T>}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
