# T3 Code plugins

Plugin je složka s `t3-plugin.json` v kořeni. T3 Code ji načte ze složky pluginů daného prostředí (výchozí je na macOS `~/Library/Application Support/T3 Code/plugins`, na Windows `%APPDATA%\T3 Code\plugins` a na Linuxu `~/.config/T3 Code/plugins`), zobrazí v **Settings → Plugins** a uživatel ji zapne. Aktivní složku lze v **Settings → Plugins** změnit nebo vrátit na výchozí; při prvním použití se obsah staré `~/.t3/plugins` bezpečně zkopíruje. Nic se nespustí dřív, než ji uživatel povolí.

## Co plugin může přidat

- nastavení a stránku v Settings (nová položka ve skupině Extensions),
- panel v Right panelu („Open a surface“, bez klávesové zkratky),
- command do command palette,
- kód, který počítá výsledek z vlastního nastavení.

## Execution profily

Plugin musí zvolit nejnižší profil, který pokrývá jeho contributions; vyšší profil znamená víc oprávnění a důraznější souhlas.

| Profil           | Contribution                                     | Co uživatel odsouhlasí                         |
| ---------------- | ------------------------------------------------ | ---------------------------------------------- |
| `declarative`    | `settings`, `settingsPages`, commandy s `action` | nic se nespouští; jen review manifestu         |
| `sandboxed-ui`   | `panels`, commandy s `handler`                   | kód běží v izolovaném frame bez sítě a souborů |
| `trusted-worker` | `main`, capability `network` a `shell:run`       | explicitní souhlas s každou capability         |

## Capabilities

Capability je oprávnění, které host může odmítnout:

- `settings:own` — kód smí číst a zapisovat vlastní nastavení,
- `network` — výchozí je bez sítě; patent jen pro `trusted-worker`,
- `shell:run` — deklarativní command smí spustit shell; kód nikdy nesmí Libovolný příkaz sám.

## První plugin

1. Otevři Settings → Plugins. V sekci **Plugins folder** je vidět aktivní složka a tlačítkem **Create plugin** můžeš nechat vytvořit starter s `t3-plugin.json`.
2. Nebo zkopíruj složku [`hello-world`](../../packages/t3-plugins/examples/hello-world) do aktivní složky pluginů jako `example.hello-world`.
3. Dej **Reload plugins** a plugin zapni; v command palette najdeš „Otevřít dokumentaci pluginů“.

## Víc informací

- [Manifest](./manifest.md) — pole manifestu a pravidla validace
- [Příklady](./examples.md) — tři pluginy od nejjednoduššího po panel a settings page
- [Bezpečnostní model](./security.md) — sandbox, capabilities, souhlas
- [SDK](../../packages/t3-plugins/README.md) — exporty balíčku `t3-plugins`
