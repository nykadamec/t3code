export function pluginSlug(name: string): string {
  const slug = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/g, "");
  return /^[a-z0-9]/.test(slug) ? slug : "my-plugin";
}

export function starterPluginManifest(input: { readonly id: string; readonly name: string }) {
  return {
    $schema: "https://t3.codes/schemas/t3-plugin-v1.json",
    id: input.id,
    name: input.name,
    version: "1.0.0",
    apiVersion: 1,
    execution: "declarative",
    description: "Starter plugin created in T3 Code.",
    capabilities: [],
    contributes: {
      settings: {
        greeting: {
          type: "text",
          title: "Greeting",
          description: "Sample setting for your plugin.",
          default: "Hello",
        },
      },
    },
  };
}
