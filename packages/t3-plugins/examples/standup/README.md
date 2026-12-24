# standup

Plugin s code handlerem. Ukazuje, že kód dostane jen nastavení, logování a kontext vlákna — ne síť ani soubory.

Ukazuje:

- `execution: "sandboxed-ui"` — kód běží v izolovaném frame, ne v hlavním vlákně aplikace,
- `capabilities: ["settings:own"]` — jediná capability, kterou kód potřebuje,
- `contributes.commands[].handler` → export `handlers.summarize` v `plugin.js`,
- výsledek `kind: "markdown"` se zobrazí v dialogu po vyvolání commandu.

## Proč `main` chybí

`main` je vyhrazen pro profil `trusted-worker`, kde kód běží ve vlastním procesu a může dostat capability `network` nebo `shell:run`. Tento příklad žije v sandboxu bez sítě, takže `main` nepotřebuje a nesmí mít.

## Spuštění

Zkopíruj složku do aktivní složky pluginů (Settings → Plugins → **Plugins folder**) jako `example.standup`, reloadni pluginy a v command palette hledej „Shrnout standup“.
