import { EnvironmentId } from "@t3tools/contracts";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { PluginFolderSettings } from "./PluginFolderSettings";

const setup = vi.hoisted(() => ({
  update: vi.fn(
    (
      _patch: unknown,
      options?: { readonly onSaved?: () => void; readonly onFailed?: () => void },
    ) => {
      options?.onSaved?.();
    },
  ),
  pickFolder: vi.fn(async () => "/picked/plugins" as string | null),
  onChanged: vi.fn(),
  target: {
    _tag: "BearerConnectionTarget",
    connectionId: "local:primary",
  } as unknown,
}));

vi.mock("./SettingsScopeContext", () => ({
  useSettingsScope: () => ({
    environment: { environmentId: "env-1", entry: { target: setup.target } },
  }),
}));
vi.mock("../../hooks/useSettings", () => ({
  useUpdateEnvironmentSettings: () => setup.update,
}));
vi.mock("../../localApi", () => ({
  ensureLocalApi: () => ({ dialogs: { pickFolder: setup.pickFolder } }),
}));

const defaultFolder = {
  path: "/Users/test/plugins",
  defaultPath: "/Users/test/plugins",
  configuredPath: "",
  isDefault: true,
  error: null,
};

afterEach(() => {
  delete (window as unknown as { desktopBridge?: unknown }).desktopBridge;
  setup.target = { _tag: "BearerConnectionTarget", connectionId: "local:primary" };
  vi.clearAllMocks();
});

it("picks a folder for the desktop-local backend and saves it", async () => {
  (window as unknown as { desktopBridge?: unknown }).desktopBridge = {
    pickFolder: vi.fn(),
  };
  await using _screen = await render(
    <PluginFolderSettings
      environmentId={EnvironmentId.make("env-1")}
      folder={defaultFolder}
      onChanged={setup.onChanged}
    />,
  );
  await expect.element(page.getByText("/Users/test/plugins")).toBeVisible();
  await page.getByRole("button", { name: "Choose folder" }).click();
  expect(setup.pickFolder).toHaveBeenCalledWith({
    initialPath: "/Users/test/plugins",
    targetEnvironmentId: "primary",
  });
  await vi.waitFor(() =>
    expect(setup.update).toHaveBeenCalledWith(
      { pluginsDirectory: "/picked/plugins" },
      expect.any(Object),
    ),
  );
  expect(setup.onChanged).toHaveBeenCalled();
});

it("offers only manual path editing and reset for a remote environment", async () => {
  setup.target = {
    _tag: "BearerConnectionTarget",
    connectionId: "remote-env",
  };
  (window as unknown as { desktopBridge?: unknown }).desktopBridge = {
    pickFolder: vi.fn(),
  };
  await using _screen = await render(
    <PluginFolderSettings
      environmentId={EnvironmentId.make("env-1")}
      folder={{
        ...defaultFolder,
        path: "/srv/custom-plugins",
        configuredPath: "/srv/custom-plugins",
        isDefault: false,
      }}
      onChanged={setup.onChanged}
    />,
  );
  expect(page.getByRole("button", { name: "Choose folder" }).elements()).toHaveLength(0);
  await page.getByRole("button", { name: "Use default" }).click();
  expect(setup.update).toHaveBeenCalledWith({ pluginsDirectory: "" }, expect.any(Object));
  expect(setup.pickFolder).not.toHaveBeenCalled();
});
