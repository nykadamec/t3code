# T3 Code plugins

Plugin je složka s `t3-plugin.json` v kořeni. T3 Code ji načte z T3 home (výchozí `~/.t3/plugins/<id>/`), zobrazí v **Settings → Plugins** a uživatel ji zapne. Nic se nespustí dřív, než ji uživatel povolí.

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

1. Zkopíruj složku [`hello-world`](../../packages/t3-plugins/examples/hello-world) do `~/.t3/plugins/example.hello-world`.
2. Otevři Settings → Plugins → **Reload plugins**.
3. Zapni plugin; v command palette najdeš „Otevřít dokumentaci pluginů“.

## Víc informací

- [Manifest](./manifest.md) — pole manifestu a pravidla validace
- [Příklady](./examples.md) — tři pluginy od nejjednoduššího po panel a settings page
- [Bezpečnostní model](./security.md) — sandbox, capabilities, souhlas
- [SDK](../../packages/t3-plugins/README.md) — exporty balíčku `t3-plugins`
