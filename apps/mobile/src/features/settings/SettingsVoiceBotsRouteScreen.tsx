import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  LIVE_VOICE_PROVIDERS,
  type LiveVoiceProvider,
  type VoiceBot,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { TextInput, View } from "react-native";
import { useNavigation } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { uuidv4 } from "../../lib/uuid";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import {
  EMPTY_VOICE_BOT,
  VOICE_BOT_COLORS,
  voiceBotColor,
  voiceBotVoiceOptions,
} from "../live-voice/voiceBots";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsScreen } from "./components/SettingsScreen";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";
import { resolveMobileSettingsTargets } from "./settings-scoped-server";
import { useSettingsWriter } from "./useSettingsWriter";

export function SettingsVoiceBotsRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { selectedTargets } = useSettingsEnvironmentFilter();
  const scopedTargets = resolveMobileSettingsTargets(selectedTargets, null);
  const noTargets = scopedTargets.length === 0;
  return (
    <SettingsScreen title={gt`AI bots`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <Text className="px-2 text-sm text-foreground-muted">
          <T>
            Reusable voice personas with their own instructions, voice, and greeting. Shared with
            every client connected to the environment.
          </T>
        </Text>
        {noTargets ? (
          <SettingsSection>
            <ListActionRow
              label={gt`No connected environments`}
              description={gt`Connect an environment to store bots on it.`}
              disabled
              onPress={() => undefined}
            />
          </SettingsSection>
        ) : (
          scopedTargets.map((target) => (
            <VoiceBotsEnvironmentSection
              key={target.environment.environmentId}
              target={target}
              environmentId={target.environment.environmentId}
              label={target.environment.label}
            />
          ))
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

function newBotId(): string {
  return uuidv4();
}

function VoiceBotsEnvironmentSection(props: {
  readonly target: ReturnType<typeof resolveMobileSettingsTargets>[number];
  readonly environmentId: EnvironmentId;
  readonly label: string;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(props.environmentId));
  const canWrite = useEnvironmentScope(props.environmentId, AuthSettingsWriteScope);
  const write = useSettingsWriter();
  const bots = settings?.voiceBots ?? [];
  const activeId = settings?.activeVoiceBotId ?? "";
  const [editing, setEditing] = useState<VoiceBot | "new" | null>(null);

  const save = (bot: VoiceBot) => {
    const now = new Date().toISOString();
    const existing = bots.find((item) => item.id === bot.id);
    const next: VoiceBot = {
      ...bot,
      name: bot.name.trim(),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    const nextBots = existing
      ? bots.map((item) => (item.id === bot.id ? next : item))
      : [...bots, next];
    void write([props.target], [
      {
        environmentId: props.environmentId,
        patch: {
          voiceBots: nextBots,
          ...(activeId ? {} : { activeVoiceBotId: next.id }),
        },
      },
    ]);
    setEditing(null);
  };

  return (
    <View className="gap-3">
      {editing ? (
        <VoiceBotEditor
          key={editing === "new" ? "new" : editing.id}
          bot={editing === "new" ? null : editing}
          environmentId={props.environmentId}
          label={props.label}
          close={() => setEditing(null)}
          save={save}
        />
      ) : null}
      <SettingsSection title={props.label}>
        <ListChoiceRow
          label={gt`No bot`}
          description={gt`Use the destination provider and voice settings.`}
          selected={activeId === ""}
          disabled={!canWrite}
          onPress={() =>
            void write([props.target], [
              {
                environmentId: props.environmentId,
                patch: { activeVoiceBotId: "" },
              },
            ])
          }
        />
        {bots.map((bot) => (
          <View key={bot.id} className="border-t border-border-subtle">
            <ListChoiceRow
              label={bot.name}
              leading={
                <View
                  className="size-5 rounded-full"
                  style={{ backgroundColor: voiceBotColor(bot.color) }}
                />
              }
              description={`${voiceBotProviderLabel(bot.provider)}${bot.voice ? ` · ${bot.voice}` : ""}${bot.description ? ` — ${bot.description}` : ""}`}
              selected={activeId === bot.id}
              disabled={!canWrite}
              onPress={() =>
                void write([props.target], [
                  {
                    environmentId: props.environmentId,
                    patch: { activeVoiceBotId: bot.id },
                  },
                ])
              }
            />
            <View className="flex-row gap-2 border-t border-border-subtle px-4 py-2">
              <Button
                tone="secondary"
                size="compact"
                label={gt`Edit`}
                disabled={!canWrite}
                onPress={() => setEditing(bot)}
              />
              <Button
                tone="text"
                size="compact"
                label={gt`Delete`}
                disabled={!canWrite}
                onPress={() =>
                  void write(
                    [props.target],
                    [
                      {
                        environmentId: props.environmentId,
                        patch: {
                          voiceBots: bots.filter((item) => item.id !== bot.id),
                          ...(activeId === bot.id ? { activeVoiceBotId: "" } : {}),
                        },
                      },
                    ],
                  )
                }
              />
            </View>
          </View>
        ))}
        <View className="flex-row flex-wrap gap-2 border-t border-border-subtle px-4 py-3">
          <Button
            tone="primary"
            size="compact"
            label={gt`New bot`}
            disabled={!canWrite}
            onPress={() => setEditing("new")}
          />
          <Button
            tone="secondary"
            size="compact"
            icon="bubble.left"
            label={gt`Chat with a bot`}
            onPress={() =>
              navigation.navigate("BotChat", {
                environmentId: props.environmentId,
                ...(activeId ? { botId: activeId } : {}),
              })
            }
          />
        </View>
      </SettingsSection>
    </View>
  );
}

function voiceBotProviderLabel(provider: LiveVoiceProvider): string {
  return provider === "google" ? "Google Gemini Live" : "OpenAI Realtime";
}

function Field(props: {
  readonly label: string;
  readonly value: string;
  readonly onChangeText: (value: string) => void;
  readonly placeholder?: string;
  readonly multiline?: boolean;
  readonly maxLength?: number;
}) {
  return (
    <View className="gap-1.5 px-4 py-2">
      <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
        {props.label}
      </Text>
      <TextInput
        value={props.value}
        onChangeText={props.onChangeText}
        placeholder={props.placeholder}
        placeholderTextColor="#8b8b93"
        multiline={props.multiline}
        maxLength={props.maxLength}
        className="min-h-10 rounded-xl border border-border bg-card px-3 py-2 text-base text-foreground"
        style={props.multiline ? { minHeight: 110, textAlignVertical: "top" } : undefined}
      />
    </View>
  );
}

function VoiceBotEditor(props: {
  readonly bot: VoiceBot | null;
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly close: () => void;
  readonly save: (bot: VoiceBot) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [draft, setDraft] = useState<VoiceBot>(() =>
    props.bot
      ? { ...props.bot }
      : {
          ...EMPTY_VOICE_BOT,
          id: newBotId(),
          name: "",
          provider: "google",
        },
  );
  const patch = (value: Partial<VoiceBot>) => setDraft((current) => ({ ...current, ...value }));
  const voiceOptions = voiceBotVoiceOptions(draft.provider);
  const canSave = draft.name.trim().length > 0;
  return (
    <SettingsSection title={gt`${{ label: props.bot ? props.bot.name : props.label }}`}>
      <Field
        label={gt`Name`}
        value={draft.name}
        onChangeText={(name) => patch({ name })}
        maxLength={80}
        placeholder={gt`Name`}
      />
      <Field
        label={gt`Description`}
        value={draft.description}
        onChangeText={(description) => patch({ description })}
        maxLength={500}
        placeholder={gt`Short description`}
      />
      <View className="gap-1.5 px-4 py-2">
        <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
          {gt`Personality and instructions`}
        </Text>
        <TextInput
          value={draft.instructions}
          onChangeText={(instructions) => patch({ instructions })}
          multiline
          maxLength={20_000}
          placeholder={gt`You are…`}
          placeholderTextColor="#8b8b93"
          className="min-h-24 rounded-xl border border-border bg-card px-3 py-2 text-base text-foreground"
          style={{ minHeight: 110, textAlignVertical: "top" }}
        />
      </View>
      <View className="border-t border-border-subtle">
        <Text className="px-4 pt-3 text-xs font-medium text-foreground-muted">{gt`Provider`}</Text>
        {LIVE_VOICE_PROVIDERS.map((provider) => (
          <ListChoiceRow
            key={provider}
            label={m(provider === "google" ? msg`Google Gemini Live` : msg`OpenAI Realtime`)}
            selected={draft.provider === provider}
            onPress={() => patch({ provider, voice: "" })}
          />
        ))}
      </View>
      <View className="border-t border-border-subtle">
        <Text className="px-4 pt-3 text-xs font-medium text-foreground-muted">{gt`Voice`}</Text>
        <ListChoiceRow
          label={gt`Provider default`}
          selected={draft.voice === ""}
          onPress={() => patch({ voice: "" })}
        />
        {voiceOptions.map(([voice, style]) => (
          <ListChoiceRow
            key={voice}
            label={`${voice} · ${m(style)}`}
            selected={draft.voice === voice}
            onPress={() => patch({ voice })}
          />
        ))}
      </View>
      <Field
        label={gt`Greeting`}
        value={draft.greeting}
        onChangeText={(greeting) => patch({ greeting })}
        maxLength={500}
        placeholder={gt`Opening line`}
      />
      <View className="border-t border-border-subtle">
        <Text className="px-4 pt-3 text-xs font-medium text-foreground-muted">{gt`Color`}</Text>
        <View className="flex-row flex-wrap gap-3 px-4 py-3">
          {VOICE_BOT_COLORS.map((color) => (
            <Button
              key={color.id}
              tone={draft.color === color.id ? "primary" : "secondary"}
              size="compact"
              label={color.id}
              onPress={() => patch({ color: color.id })}
            />
          ))}
        </View>
      </View>
      <View className="flex-row gap-2 border-t border-border-subtle px-4 py-3">
        <Button tone="primary" size="compact" label={gt`Save`} disabled={!canSave} onPress={() => props.save(draft)} />
        <Button tone="secondary" size="compact" label={gt`Cancel`} onPress={props.close} />
      </View>
    </SettingsSection>
  );
}
