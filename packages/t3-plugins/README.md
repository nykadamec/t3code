# t3-plugins

SDK a validátor pro T3 Code pluginy. Balíček je isomorfní (bez DOM, bez Reactu): server z něj čte manifesty, web z něj bere typy, protokol a registr contributions.

## Exporty

- `t3-plugins/manifest` — Effect Schema manifestu, `parseManifest`
- `t3-plugins/api` — typy `PluginContext`, `PluginResult`, `PanelContext`
- `t3-plugins/bridge` — typ zmrazeného `window.t3`, jediného API pluginového kódu
- `t3-plugins/protocol` — zprávy host ↔ frame a jejich guards
- `t3-plugins/registry` — validace, výchozí hodnoty nastavení, sloučení contributions

## Execution profily

Stejně jako v Orce platí, že plugin požádá o nejnižší profil, který mu stačí:

| Profil           | Co smí                                                                | Schválení                       |
| ---------------- | --------------------------------------------------------------------- | ------------------------------- |
| `declarative`    | nastavení, settings pages, commandy s vestavěnou akcí                 | žádný kód se nespustí           |
| `sandboxed-ui`   | navíc panely a code handlery v izolovaném frame                       | review manifestu                |
| `trusted-worker` | navíc `main` ve vlastním procesu a capability `network` / `shell:run` | explicitní souhlas s capability |

Capability jsou `settings:own`, `network` a `shell:run`. Frame nemá síť ani soubory; `network` proto vyžaduje `trusted-worker`.

## Ukázky

- [`examples/hello-world`](./examples/hello-world) — nejmenší deklarativní plugin
- [`examples/standup`](./examples/standup) — code handler a markdown výsledek
- [`examples/workspace-notes`](./examples/workspace-notes) — settings page + right panel bez zkratky

Podrobnosti jsou v `docs/plugins/` v kořeni repozitáře.
