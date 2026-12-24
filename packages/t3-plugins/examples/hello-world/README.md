# hello-world

Nejmenší možný plugin: jedno textové nastavení a jeden command, žádný kód.

Ukazuje:

- `execution: "declarative"` — nejnižší profil, instalace bez provádění kódu,
- `contributes.settings` s polem `type`, `title`, `default`,
- command s vestavěnou akcí `open-url` (místo spouštění shellu).

## Instalace

Složku zkopíruj do aktivní složky pluginů (Settings → Plugins → **Plugins folder**) jako `example.hello-world` a dej **Reload plugins**. Plugin pak najdeš v seznamu; nastavení `greeting` se zobrazí na jeho stránce a command v command palette.

## Co se nestane

Plugin nemá `main`, takže se nespustí žádný jeho kód. Akce `open-url` otevírá jen https adresu a nepotřebuje capability.
