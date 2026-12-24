# workspace-notes

Ukazuje dvě nové extension points najednou:

- `contributes.settingsPages` — položka v settings sidebaru (skupina Extensions) a nativní stránka se sekcemi a řádky,
- `contributes.panels` — vlastní panel v Right panelu, otevřitelný z „Open a surface“.

Panel **nemá klávesovou zkratku**. V launcheru i v `+` menu je uveden titulkem a ikonou, bez `Kbd` chipu; klávesové zkratky aplikace (`B`, `T`, `F`, `D`, `P`, `L`, `M`, `S`) zůstávají nedotčené.

## Jak to spolu komunikuje

Host před spuštěním pluginového kódu zmrazí na frame `window.t3`. Panel přes něj čte a zapisuje stejné nastavení, které vidí settings stránka:

```ts
t3.settings.get("notes");
await t3.settings.set("notes", value);
t3.on("theme", ({ theme }) => /* přebarvení */);
```

Barvy nejsou součástí zprávy — host vkládá `--t3-*` CSS proměnné a při změně tématu je aktualizuje bez reloadu frame.

Vlastní nastavení se ukládá do `~/.t3/userdata/plugins.json`, nikdo jiný ho nečte.

## Instalace

Zkopíruj složku do aktivní složky pluginů (Settings → Plugins → **Plugins folder**) jako `example.workspace-notes`, v Settings → Plugins dej **Reload plugins** a zapni plugin. Položka „Notes“ se objeví v Extensions. Panel otevřeš v libovolném vlákně přes „Open a surface“ → Notes.
