/**
 * Experimental Bot Vision: streams the connected thread's active preview tab into a floating
 * mini-player while a live call runs, with picture-in-picture on iOS.
 */
import type { ScopedThreadRef } from "@t3tools/contracts";
import { previewPdfAssetUrl } from "@t3tools/shared/preview";
import * as Option from "effect/Option";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useAppForeground } from "../../lib/appState";
import { useThreadServerBrowserTabs } from "../../state/preview";
import { usePreparedConnection } from "../../state/session";
import { latestBrowserTab } from "../browser/browserTabs";
import {
  PreviewStreamWebView,
  type PreviewPictureInPictureState,
  type PreviewStreamRef,
} from "../browser/PreviewStreamWebView";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

const MINI_WIDTH = 208;
const MINI_ASPECT_RATIO = 16 / 10;
const NO_PICTURE_IN_PICTURE: PreviewPictureInPictureState = { supported: false, active: false };

export function LiveVoiceBotVision({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { themeVariables } = useAppearancePreferences();
  const { tabs } = useThreadServerBrowserTabs({
    environmentId: threadRef.environmentId,
    threadId: threadRef.threadId,
    enabled: true,
  });
  const tab = latestBrowserTab(tabs);
  const prepared = usePreparedConnection(threadRef.environmentId);
  const httpBaseUrl = Option.isSome(prepared) ? prepared.value.httpBaseUrl : null;
  const foreground = useAppForeground();
  const streamRef = useRef<PreviewStreamRef>(null);
  const [minimized, setMinimized] = useState(false);
  const [dismissedTabId, setDismissedTabId] = useState<string | null>(null);
  const [pictureInPicture, setPictureInPicture] =
    useState<PreviewPictureInPictureState>(NO_PICTURE_IN_PICTURE);
  // A tab the stream reports gone stays hidden until the tab list moves on.
  const visibleTab = tab !== null && dismissedTabId !== tab.tabId ? tab : null;
  const background = themeVariables["--color-sheet-solid"];
  const pdfUri =
    visibleTab?.navStatus._tag === "Success"
      ? previewPdfAssetUrl(visibleTab.navStatus.url, httpBaseUrl)
      : null;

  return (
    <View
      className="absolute right-3 overflow-hidden rounded-2xl border border-border bg-card shadow-md shadow-black/20"
      style={{ top: insets.top + 8, width: MINI_WIDTH }}
    >
      <View className="flex-row items-center gap-1 px-2 py-1.5">
        <Text
          className="min-w-0 flex-1 text-2xs font-t3-bold tracking-[0.6px] text-foreground-muted"
          numberOfLines={1}
        >
          {gt`Bot Vision`}
        </Text>
        {visibleTab !== null && Platform.OS === "ios" && pictureInPicture.supported ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              pictureInPicture.active ? gt`Exit picture in picture` : gt`Picture in picture`
            }
            hitSlop={6}
            onPress={() => streamRef.current?.togglePictureInPicture()}
            className="size-6 items-center justify-center rounded-full active:opacity-70"
          >
            <SymbolView
              name={
                pictureInPicture.active
                  ? { ios: "pip.exit", android: "visibility" }
                  : { ios: "pip.enter", android: "visibility" }
              }
              size={12}
              tintColorClassName="accent-icon-muted"
            />
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={minimized ? gt`Show Bot Vision` : gt`Minimize Bot Vision`}
          hitSlop={6}
          onPress={() => setMinimized((value) => !value)}
          className="size-6 items-center justify-center rounded-full active:opacity-70"
        >
          <SymbolView
            name={minimized ? "chevron.down" : "xmark"}
            size={12}
            tintColorClassName="accent-icon-muted"
          />
        </Pressable>
      </View>
      {minimized ? null : visibleTab !== null ? (
        <View style={{ width: MINI_WIDTH, aspectRatio: MINI_ASPECT_RATIO }}>
          <PreviewStreamWebView
            key={`${threadRef.environmentId}:${threadRef.threadId}:${visibleTab.tabId}`}
            environmentId={threadRef.environmentId}
            threadId={threadRef.threadId}
            tabId={visibleTab.tabId}
            pdfUri={pdfUri}
            interactive={false}
            background={background}
            compact
            paused={!foreground}
            ref={streamRef}
            onPictureInPicture={(state) =>
              setPictureInPicture({ supported: state.supported, active: state.active })
            }
            onGone={() => setDismissedTabId(visibleTab.tabId)}
          />
        </View>
      ) : (
        <View
          className="items-center justify-center border-t border-dashed border-border px-3"
          style={{ aspectRatio: MINI_ASPECT_RATIO }}
        >
          <Text className="text-center text-2xs text-foreground-muted">
            {gt`Open a preview tab in this thread to see the environment during the call.`}
          </Text>
        </View>
      )}
    </View>
  );
}
