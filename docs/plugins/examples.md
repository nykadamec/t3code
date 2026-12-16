# Ukázkové pluginy

Tři pluginy v [`packages/t3-plugins/examples`](../../packages/t3-plugins/examples) ukazují jednotlivé vrstvy API.

## 1. hello-world — nejmenší možný

[Manifest](../../packages/t3-plugins/examples/hello-world/t3-plugin.json) má jen `id`, `name`, `version`, `apiVersion`, `execution: "declarative"`, `contributes.settings` a jeden command s akcí `open-url`. Žádný kód se nespustí.

Ukazuje: nastavení se zobrazí na detailu pluginu, command v command palette, `capabilities: []`.

## 2. standup — code handler

[Manifest](../../packages/t3-plugins/examples/standup/t3-plugin.json) přidává `execution: "sandboxed-ui"`, `capabilities: ["settings:own"]` a command s `handler`. [plugin.js](../../packages/t3-plugins/examples/standup/plugin.js) exportuje:

```js
export const handlers = {
  summarize: (context) => ({
    kind: "markdown",
    markdown: `# Standup za ${context.settings.get("days")} dní`,
  }),
};
```

Host zavolá handler jen po vyvolání commandu, ve frame bez sítě a souborů, a zobrazí výsledek v dialogu.

## 3. workspace-notes — settings page a right panel

Nejúplnější ukázka. [Manifest](../../packages/t3-plugins/examples/workspace-notes/t3-plugin.json) obsahuje `settings.notes`, `settingsPages[notes]` a `panels[notes]`.

- Settings stránka „Notes“ se objeví v sidebaru ve skupině Extensions. Řádky jsou nativní; `markdown` řádek ukazuje text pod polem.
- Panel v Right panelu běží v [panel.html](../../packages/t3-plugins/examples/workspace-notes/panel.html). Host tam před spuštěním kódu zmrazí `window.t3`:

```ts
t3.settings.get("notes");
await t3.settings.set("notes", value);
t3.on("theme", ({ theme }) => document.documentElement.classList.toggle("dark", theme === "dark"));
```

Panel čte a píše stejné nastavení jako Settings. Barvy bere z CSS proměnných `--t3-*`, které host aktualizuje bez reloadu frame.

Panel **nemá klávesovou zkratku**; v „Open a surface“ je jen titulek a ikona.
