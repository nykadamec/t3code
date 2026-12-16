import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as PluginService from "./PluginService.ts";

const layer = Layer.merge(
  ServerConfig.layerTest(process.cwd(), { prefix: "t3-plugin-service-test-" }).pipe(
    Layer.provide(NodeServices.layer),
  ),
  NodeServices.layer,
);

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
      yield* fs.writeFileString(
        path.join(pluginDir, "t3-plugin.json"),
        JSON.stringify(manifest),
      );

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
});
