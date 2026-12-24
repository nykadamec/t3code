import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import { WS_METHODS } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime";

export const pluginsList = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:plugins:list",
  tag: WS_METHODS.pluginsList,
  staleTimeMs: 5_000,
  idleTtlMs: 60_000,
});

export const pluginsReload = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:plugins:reload",
  tag: WS_METHODS.pluginsReload,
});

export const pluginsSetEnabled = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:plugins:set-enabled",
  tag: WS_METHODS.pluginsSetEnabled,
});

export const pluginsUpdateSettings = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:plugins:update-settings",
  tag: WS_METHODS.pluginsUpdateSettings,
});

export const pluginsSetPageVisible = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:plugins:set-page-visible",
  tag: WS_METHODS.pluginsSetPageVisible,
});

export const pluginsCreate = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:plugins:create",
  tag: WS_METHODS.pluginsCreate,
});
