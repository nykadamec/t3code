import {
  AuthSettingsWriteScope,
  DEFAULT_LIVE_VOICE_MODEL,
  DEFAULT_OPENAI_LIVE_VOICE_MODEL,
  type EnvironmentId,
  type LiveVoiceKeys,
  type LiveVoiceProvider,
  type ServerSettingsPatch,
  type SettingsSecretValue,
} from "@t3tools/contracts";
import { getLiveVoiceKeys, setLiveVoiceKey } from "@t3tools/client-runtime/voice-input";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import * as Option from "effect/Option";
import { msg, useGT, useMessages } from "gt-react-native";
import { useEffect, useState, useSyncExternalStore } from "react";
import { TextInput, View } from "react-native";
import { useNavigation } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import type * as MobilePreferences from "../../persistence/mobile-preferences";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { runSpeech } from "../voice-input/voiceDestination";
import { liveVoiceSession } from "../live-voice/liveVoiceSession";
import { findActiveVoiceBot, voiceBotVoiceOptions } from "../live-voice/voiceBots";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";

export function SettingsLiveVoiceRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const { availableTargets, selectedTargets } = useSettingsEnvironmentFilter();
  const prefs = AsyncResult.isSuccess(preferencesResult) ? preferencesResult.value : {};
  const destination = prefs.liveVoiceDestination ?? { kind: "off" as const };
  const provider: LiveVoiceProvider | null =
    destination.kind === "off" ? null : destination.kind;
  const environmentId = destination.kind === "off" ? null : destination.environmentId;
  const targets = selectedTargets.length > 0 ? selectedTargets : availableTargets;
  const ready = AsyncResult.isSuccess(preferencesResult) && !preferencesResult.waiting;
  const m = useMessages();

  const save = (patch: Partial<MobilePreferences.Preferences>) => {
    void savePreferences(patch);
  };

  const selectProvider = (next: LiveVoiceProvider | "off") => {
    if (next === "off") {
      save({ liveVoiceDestination: { kind: "off" } });
      return;
    }
    const nextEnvironmentId =
      environmentId ?? targets[0]?.environmentId ?? null;
    if (!nextEnvironmentId) return;
    save({ liveVoiceDestination: { kind: next, environmentId: nextEnvironmentId } });
  };

  return (
    <SettingsScreen title={gt`Live voice`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <SettingsSection
          title={gt`Provider`}
          footer={gt`A live call talks directly to the provider; the API key stays on the environment and the device only receives a short-lived token.`}
        >
          <ListChoiceRow
            label={gt`Off`}
            selected={provider === null}
            disabled={!ready}
            onPress={() => selectProvider("off")}
          />
          <ListChoiceRow
            label={gt`Google Gemini Live`}
            selected={provider === "google"}
            disabled={!ready || (targets.length === 0 && provider !== "google")}
            onPress={() => selectProvider("google")}
          />
          <ListChoiceRow
            label={gt`OpenAI Realtime`}
            selected={provider === "openai"}
            disabled={!ready || (targets.length === 0 && provider !== "openai")}
            onPress={() => selectProvider("openai")}
          />
        </SettingsSection>

        {provider && environmentId ? (
          <>
            <LiveVoiceStartSection
              environmentId={environmentId}
              provider={provider}
              clientBotId={prefs.liveVoiceBotId ?? ""}
            />
            <SettingsSection
              title={gt`Environment`}
              footer={
                targets.length === 0
                  ? gt`No connected environments selected.`
                  : undefined
              }
            >
              {targets.map((target) => (
                <ListChoiceRow
                  key={target.environmentId}
                  label={target.label}
                  description={target.displayUrl ?? undefined}
                  selected={target.environmentId === environmentId}
                  disabled={!ready}
                  onPress={() =>
                    save({
                      liveVoiceDestination: { kind: provider, environmentId: target.environmentId },
                    })
                  }
                />
              ))}
            </SettingsSection>
            <LiveVoiceKeySection
              environmentId={environmentId}
              provider={provider}
              label={
                targets.find((target) => target.environmentId === environmentId)?.label ??
                environmentId
              }
            />
            <LiveVoiceVoiceSection
              provider={provider}
              value={
                (provider === "openai" ? prefs.liveVoiceOpenAiVoice : prefs.liveVoiceVoice) ?? ""
              }
              onChange={(voice) =>
                save(
                  provider === "openai"
                    ? { liveVoiceOpenAiVoice: voice }
                    : { liveVoiceVoice: voice },
                )
              }
            />
            <LiveVoiceBotSection
              environmentId={environmentId}
              value={prefs.liveVoiceBotId ?? ""}
              provider={provider}
              onChange={(liveVoiceBotId) => save({ liveVoiceBotId })}
            />
            <LiveVoiceServerModelsSection
              environmentId={environmentId}
              canWrite={useEnvironmentScope(environmentId, AuthSettingsWriteScope)}
            />
            {provider === "google" ? (
              <SettingsSection title={gt`Web lookups`}>
                {(
                  [
                    ["automatic", msg`Automatic`],
                    ["google", msg`Google Search`],
                    ["off", msg`Off`],
                  ] as const
                ).map(([mode, label]) => (
                  <ListChoiceRow
                    key={mode}
                    label={m(label)}
                    selected={(prefs.liveVoiceSearchMode ?? "automatic") === mode}
                    onPress={() => save({ liveVoiceSearchMode: mode })}
                  />
                ))}
              </SettingsSection>
            ) : null}
            <SettingsSection title={gt`Call behavior`}>
              <SettingsSwitchRow
                label={gt`Ask before sending`}
                subtitle={gt`The assistant tells you what it will send to T3 and waits for your OK.`}
                value={prefs.liveVoiceAskFirst !== false}
                onValueChange={(liveVoiceAskFirst) => save({ liveVoiceAskFirst })}
              />
              <SettingsSwitchRow
                label={gt`Talk over it on the speaker`}
                subtitle={gt`Experimental. Keeps the microphone open while the model speaks, using echo cancellation.`}
                value={prefs.liveVoiceTalkOverSpeaker === true}
                onValueChange={(liveVoiceTalkOverSpeaker) => save({ liveVoiceTalkOverSpeaker })}
              />
              <GreetingRow
                value={prefs.liveVoiceGreeting ?? ""}
                onSave={(liveVoiceGreeting) => save({ liveVoiceGreeting })}
              />
            </SettingsSection>
          </>
        ) : null}

        <SettingsSection title={gt`Experimental`}>
          <SettingsSwitchRow
            label={gt`Show environment image during call (experimental)`}
            subtitle={gt`Streams the active preview tab into a floating mini-player, with picture-in-picture.`}
            value={prefs.botVisionEnabled === true}
            onValueChange={(botVisionEnabled) => save({ botVisionEnabled })}
          />
        </SettingsSection>
      </ScrollView>
    </SettingsScreen>
  );
}

function GreetingRow(props: {
  readonly value: string;
  readonly onSave: (value: string) => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState(props.value);
  return (
    <View className="gap-2 border-t border-border-subtle px-4 py-3">
      <Text textRole="footnote" className="font-t3-medium text-foreground">
        {gt`Greeting`}
      </Text>
      <Text className="text-xs text-foreground-muted">
        {gt`What it says when a call connects. Blank uses its own words. An active bot can override this.`}
      </Text>
      <TextInput
        value={draft}
        onChangeText={setDraft}
        maxLength={200}
        placeholder={gt`Opening line`}
        placeholderTextColor="#8b8b93"
        className="min-h-10 rounded-xl border border-border bg-card px-3 py-2 text-base text-foreground"
      />
      <Button
        tone="secondary"
        size="compact"
        label={gt`Save greeting`}
        disabled={draft.trim() === props.value}
        onPress={() => props.onSave(draft.trim())}
      />
    </View>
  );
}

function LiveVoiceKeySection(props: {
  readonly environmentId: EnvironmentId;
  readonly provider: LiveVoiceProvider;
  readonly label: string;
}) {
  const gt = useGT();
  const prepared = Option.getOrNull(usePreparedConnection(props.environmentId));
  const canManage = useEnvironmentScope(props.environmentId, AuthSettingsWriteScope);
  const [keys, setKeys] = useState<LiveVoiceKeys | "error" | null>(null);
  const [revision, setRevision] = useState(0);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads key presence from the environment voice API
  useEffect(() => {
    if (!canManage || !prepared) {
      setKeys(null);
      return;
    }
    let alive = true;
    setKeys(null);
    runSpeech(getLiveVoiceKeys(prepared)).then(
      (value) => {
        if (alive) setKeys(value);
      },
      () => {
        if (alive) setKeys("error");
      },
    );
    return () => {
      alive = false;
    };
  }, [canManage, prepared, revision, props.provider]);

  const saved = keys !== null && keys !== "error" ? keys[props.provider] : false;
  const commit = async (value: SettingsSecretValue | null) => {
    if (!prepared || !canManage || busy) return;
    setBusy(true);
    setError("");
    try {
      await runSpeech(setLiveVoiceKey(prepared, props.provider, value));
      setDraft("");
      setRevision((value) => value + 1);
    } catch {
      setError(gt`Couldn’t save this change. Check your connection and try again.`);
    }
    setBusy(false);
  };

  return (
    <SettingsSection
      title={gt`API key`}
      footer={gt`The key stays on ${{ environment: props.label }}. Anyone with voice access there can bill it.`}
    >
      <View className="gap-3 px-4 py-3">
        <Text className="text-sm text-foreground">
          {keys === null
            ? gt`Checking…`
            : keys === "error"
              ? gt`Could not load keys`
              : saved
                ? gt`${{ provider: props.provider === "google" ? "Google" : "OpenAI" }} key saved`
                : gt`No ${{ provider: props.provider === "google" ? "Google" : "OpenAI" }} key saved`}
        </Text>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          placeholder={gt`Enter API key`}
          placeholderTextColor="#8b8b93"
          className="min-h-10 rounded-xl border border-border bg-card px-3 py-2 text-base text-foreground"
        />
        {error ? <Text className="text-sm text-danger-foreground">{error}</Text> : null}
        <View className="flex-row gap-2">
          <Button
            tone="primary"
            size="compact"
            label={saved ? gt`Replace key` : gt`Save key`}
            disabled={!prepared || !canManage || busy || draft.trim().length === 0}
            onPress={() => void commit(draft.trim())}
          />
          {saved ? (
            <Button
              tone="secondary"
              size="compact"
              label={gt`Remove key`}
              disabled={!prepared || !canManage || busy}
              onPress={() => void commit(null)}
            />
          ) : null}
          {keys === "error" ? (
            <Button
              tone="secondary"
              size="compact"
              label={gt`Retry`}
              onPress={() => setRevision((value) => value + 1)}
            />
          ) : null}
        </View>
        {!canManage ? (
          <Text className="text-xs text-foreground-muted">
            {gt`Voice access to this environment is needed to manage its key.`}
          </Text>
        ) : null}
      </View>
    </SettingsSection>
  );
}

function LiveVoiceVoiceSection(props: {
  readonly provider: LiveVoiceProvider;
  readonly value: string;
  readonly onChange: (voice: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const options = voiceBotVoiceOptions(props.provider);
  return (
    <SettingsSection
      title={gt`Voice`}
      footer={gt`The voice speaks with. Applies to the next conversation. An active bot can override this.`}
    >
      <ListChoiceRow
        label={gt`Provider default`}
        selected={props.value === ""}
        onPress={() => props.onChange("")}
      />
      <View className="max-h-72 overflow-hidden">
        {options.map(([voice, style]) => (
          <ListChoiceRow
            key={voice}
            label={`${voice} · ${m(style)}`}
            selected={props.value === voice}
            onPress={() => props.onChange(voice)}
          />
        ))}
      </View>
    </SettingsSection>
  );
}

function LiveVoiceBotSection(props: {
  readonly environmentId: EnvironmentId;
  readonly provider: LiveVoiceProvider;
  readonly value: string;
  readonly onChange: (botId: string) => void;
}) {
  const gt = useGT();
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(props.environmentId));
  const bots = settings?.voiceBots ?? [];
  return (
    <SettingsSection
      title={gt`AI bot`}
      footer={gt`The chosen bot overrides the provider, voice, instructions, and greeting. Manage bots in Settings → AI bots.`}
    >
      <ListChoiceRow
        label={gt`No bot`}
        selected={props.value === ""}
        onPress={() => props.onChange("")}
      />
      {bots.map((bot) => (
        <ListChoiceRow
          key={bot.id}
          label={bot.name}
          description={`${bot.provider === "google" ? "Google Gemini Live" : "OpenAI Realtime"}${bot.voice ? ` · ${bot.voice}` : ""}`}
          selected={props.value === bot.id}
          onPress={() => props.onChange(bot.id)}
        />
      ))}
      {bots.length === 0 ? (
        <View className="px-4 py-3">
          <Text className="text-sm text-foreground-muted">
            {gt`No bots stored on this environment yet.`}
          </Text>
        </View>
      ) : null}
    </SettingsSection>
  );
}

function LiveVoiceServerModelsSection(props: {
  readonly environmentId: EnvironmentId;
  readonly canWrite: boolean;
}) {
  const gt = useGT();
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(props.environmentId));
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "live voice settings update",
    reportFailure: true,
  });
  const [googleModel, setGoogleModel] = useState(settings?.liveVoiceModel ?? "");
  const [openAiModel, setOpenAiModel] = useState(settings?.liveVoiceOpenAiModel ?? "");
  const save = (patch: ServerSettingsPatch) =>
    void updateSettings({ environmentId: props.environmentId, input: { patch } });
  return (
    <SettingsSection
      title={gt`Models`}
      footer={gt`Saved on this environment and used for the next call.`}
    >
      <View className="gap-2 px-4 py-3">
        <Text textRole="footnote" className="font-t3-medium text-foreground">
          {gt`Google model`}
        </Text>
        <TextInput
          value={googleModel}
          onChangeText={setGoogleModel}
          editable={props.canWrite}
          placeholder={DEFAULT_LIVE_VOICE_MODEL}
          placeholderTextColor="#8b8b93"
          className="min-h-10 rounded-xl border border-border bg-card px-3 py-2 text-base text-foreground"
        />
        <Button
          tone="secondary"
          size="compact"
          label={gt`Save Google model`}
          disabled={
            !props.canWrite || googleModel.trim() === (settings?.liveVoiceModel ?? "")
          }
          onPress={() => save({ liveVoiceModel: googleModel.trim() || null })}
        />
      </View>
      <View className="gap-2 border-t border-border-subtle px-4 py-3">
        <Text textRole="footnote" className="font-t3-medium text-foreground">
          {gt`OpenAI model`}
        </Text>
        <TextInput
          value={openAiModel}
          onChangeText={setOpenAiModel}
          editable={props.canWrite}
          placeholder={DEFAULT_OPENAI_LIVE_VOICE_MODEL}
          placeholderTextColor="#8b8b93"
          className="min-h-10 rounded-xl border border-border bg-card px-3 py-2 text-base text-foreground"
        />
        <Button
          tone="secondary"
          size="compact"
          label={gt`Save OpenAI model`}
          disabled={
            !props.canWrite || openAiModel.trim() === (settings?.liveVoiceOpenAiModel ?? "")
          }
          onPress={() => save({ liveVoiceOpenAiModel: openAiModel.trim() || null })}
        />
      </View>
    </SettingsSection>
  );
}

function LiveVoiceStartSection(props: {
  readonly environmentId: EnvironmentId;
  readonly provider: LiveVoiceProvider;
  readonly clientBotId: string;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const snapshot = useSyncExternalStore(
    liveVoiceSession.subscribe,
    liveVoiceSession.getSnapshot,
    liveVoiceSession.getSnapshot,
  );
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(props.environmentId));
  const prepared = Option.getOrNull(usePreparedConnection(props.environmentId));
  const bots = settings?.voiceBots ?? [];
  const bot =
    findActiveVoiceBot(bots, props.clientBotId) ??
    findActiveVoiceBot(bots, settings?.activeVoiceBotId ?? "");
  const provider = bot?.provider ?? props.provider;
  const active = snapshot.state.phase !== "idle";
  return (
    <SettingsSection
      title={gt`Call`}
      footer={gt`The call bar stays reachable while you move around the app.`}
    >
      <View className="flex-row flex-wrap items-center gap-2 px-4 py-3">
        <Button
          tone="primary"
          size="compact"
          icon="waveform"
          label={
            active
              ? gt`In call`
              : bot
                ? gt`Start call with ${{ name: bot.name }}`
                : gt`Start live voice`
          }
          disabled={prepared === null || active}
          onPress={() => {
            if (prepared !== null) void liveVoiceSession.start(prepared, { provider, bot });
          }}
        />
        {active ? (
          <Button
            tone="danger"
            size="compact"
            icon="stop.fill"
            label={gt`End call`}
            onPress={() => liveVoiceSession.stop()}
          />
        ) : null}
        <Button
          tone="secondary"
          size="compact"
          icon="bubble.left"
          label={gt`Chat with a bot`}
          onPress={() =>
            navigation.navigate("BotChat", {
              environmentId: props.environmentId,
              ...(bot ? { botId: bot.id } : {}),
            })
          }
        />
      </View>
      {prepared === null ? (
        <View className="px-4 pb-3">
          <Text className="text-xs text-foreground-muted">
            {gt`This environment is not connected, so the call cannot get a token yet.`}
          </Text>
        </View>
      ) : null}
    </SettingsSection>
  );
}
