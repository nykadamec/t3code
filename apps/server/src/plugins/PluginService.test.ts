import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as PluginService from "./PluginService.ts";

const baseLayer = (settings: { readonly pluginsDirectory?: string } = {}) =>
  Layer.mergeAll(
    ServerConfig.layerTest(process.cwd(), { prefix: "t3-plugin-service-test-" }).pipe(
      Layer.provide(NodeServices.layer),
    ),
    ServerSettings.layerTest(settings),
    NodeServices.layer,
  );

const layer = baseLayer();

const manifest = {
  id: "example.hello-world",
  name: "Hello world",
  version: "1.0.0",
  apiVersion: 1,
  execution: "declarative",
  capabilities: [],
  contributes: {
    settings: { greeting: { type: "text", title: "Greeting", default: "Ahoj" } },
  },
};

describe("PluginService", () => {
  it.effect("discovers, enables and persists a local plugin", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const pluginDir = path.join(config.pluginsDir, "example.hello-world");
      yield* fs.makeDirectory(pluginDir, { recursive: true });
      yield* fs.writeFileString(path.join(pluginDir, "t3-plugin.json"), JSON.stringify(manifest));

      const plugins = yield* PluginService.make();
      const found = yield* plugins.list();
      assert.equal(found.plugins.length, 1);
      assert.equal(found.plugins[0]?.status, "ok");
      assert.equal(found.plugins[0]?.enabled, false);
      assert.deepStrictEqual(found.plugins[0]?.settings, { greeting: "Ahoj" });

      const enabled = yield* plugins.setEnabled("example.hello-world", true);
      assert.equal(enabled.plugins[0]?.enabled, true);

      const restored = yield* PluginService.make();
      const reread = yield* restored.list();
      assert.equal(reread.plugins[0]?.enabled, true);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("reports a broken manifest without hiding other plugins", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const brokenDir = path.join(config.pluginsDir, "example.broken");
      yield* fs.makeDirectory(brokenDir, { recursive: true });
      yield* fs.writeFileString(path.join(brokenDir, "t3-plugin.json"), "{not json");

      const plugins = yield* PluginService.make();
      const list = yield* plugins.list();
      const broken = list.plugins.find((plugin) => plugin.id === "example.broken");
      assert.equal(broken?.status, "invalid");
      assert.equal(broken?.enabled, false);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("ignores files that are not plugin folders", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      yield* fs.writeFileString(path.join(config.pluginsDir, ".DS_Store"), "finder junk");
      yield* fs.writeFileString(path.join(config.pluginsDir, "README.md"), "notes");

      const plugins = yield* PluginService.make();
      const list = yield* plugins.list();
      assert.deepStrictEqual(list.plugins, []);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("uses the macOS Application Support folder by default", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      const expected = path.join(
        config.baseDir,
        "Library",
        "Application Support",
        "T3 Code",
        "plugins",
      );
      assert.equal(config.pluginsDir, expected);
      assert.equal(yield* fs.exists(expected), true);
      const plugins = yield* PluginService.make();
      const list = yield* plugins.list();
      assert.equal(list.folder?.path, expected);
      assert.equal(list.folder?.defaultPath, expected);
      assert.equal(list.folder?.isDefault, true);
      assert.equal(list.folder?.error, null);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("reads plugins from a configured absolute folder", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const customFolder = path.join(config.baseDir, "custom-plugins");
      const pluginDir = path.join(customFolder, "example.hello-world");
      yield* fs.makeDirectory(pluginDir, { recursive: true });
      yield* fs.writeFileString(path.join(pluginDir, "t3-plugin.json"), JSON.stringify(manifest));
      const customLayer = baseLayer({ pluginsDirectory: customFolder });
      yield* Effect.gen(function* () {
        const plugins = yield* PluginService.make();
        const list = yield* plugins.list();
        assert.equal(list.folder?.path, customFolder);
        assert.equal(list.folder?.isDefault, false);
        assert.equal(list.folder?.configuredPath, customFolder);
        assert.equal(list.plugins.length, 1);
        assert.equal(list.plugins[0]?.id, "example.hello-world");
      }).pipe(Effect.provide(customLayer));
    }).pipe(Effect.provide(layer)),
  );

  it.effect("falls back to the default folder for an invalid configured path", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const plugins = yield* PluginService.make();
      const list = yield* plugins.list();
      assert.equal(list.folder?.path, config.pluginsDir);
      assert.equal(list.folder?.configuredPath, "relative/plugins");
      assert.equal(list.folder?.isDefault, true);
      assert.match(list.folder?.error ?? "", /absolute folder/i);
    }).pipe(Effect.provide(baseLayer({ pluginsDirectory: "relative/plugins" }))),
  );

  it.effect("copies existing plugins from the legacy folder without removing the original", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const legacyPlugin = path.join(config.legacyPluginsDir, "example.hello-world");
      yield* fs.makeDirectory(legacyPlugin, { recursive: true });
      yield* fs.writeFileString(
        path.join(legacyPlugin, "t3-plugin.json"),
        JSON.stringify(manifest),
      );

      const plugins = yield* PluginService.make();
      const list = yield* plugins.list();
      assert.equal(list.plugins.length, 1);
      assert.equal(list.plugins[0]?.id, "example.hello-world");
      assert.equal(
        yield* fs.exists(path.join(config.pluginsDir, "example.hello-world", "t3-plugin.json")),
        true,
      );
      assert.equal(
        yield* fs.exists(path.join(config.legacyPluginsDir, "example.hello-world", "t3-plugin.json")),
        true,
      );

      const enabled = yield* plugins.setEnabled("example.hello-world", true);
      assert.equal(enabled.plugins[0]?.enabled, true);
      const restored = yield* PluginService.make();
      const reread = yield* restored.list();
      assert.equal(reread.plugins[0]?.enabled, true);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("creates unique starter plugins in the configured folder", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const customFolder = path.join(config.baseDir, "created-plugins");
      yield* Effect.gen(function* () {
        const plugins = yield* PluginService.make();
        const first = yield* plugins.create("My first plugin");
        assert.equal(first.pluginId, "my-first-plugin");
        assert.equal(first.error, null);
        assert.equal(first.list.plugins.length, 1);
        assert.equal(first.list.plugins[0]?.status, "ok");
        assert.equal(first.list.plugins[0]?.manifest !== undefined, true);
        assert.equal(
          yield* fs.exists(
            path.join(customFolder, "my-first-plugin", "t3-plugin.json"),
          ),
          true,
        );

        const second = yield* plugins.create("My first plugin");
        assert.equal(second.pluginId, "my-first-plugin-2");
        assert.equal(second.list.plugins.length, 2);
      }).pipe(Effect.provide(baseLayer({ pluginsDirectory: customFolder })));
    }).pipe(Effect.provide(layer)),
  );
});
