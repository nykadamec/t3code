# Bezpečnostní model pluginů

Plugin je kód, který si uživatel sám nainstaloval do aktivní složky pluginů (výchozí např. `~/Library/Application Support/T3 Code/plugins` na macOS). Model je postavený na Orca profilu: co nejméně oprávnění, nic se nespustí bez zapnutí.

## Profily a oprávnění

| Profil           | Co běží                       | Schválení                              |
| ---------------- | ----------------------------- | -------------------------------------- |
| `declarative`    | nic; jen data z manifestu     | review manifestu                       |
| `sandboxed-ui`   | HTML/kód v izolovaném frame   | review manifestu                       |
| `trusted-worker` | vlastní proces s capabilities | explicitní souhlas s každou capability |

Capabilities: `settings:own`, `network`, `shell:run`. Souhlas je vázaný na verzi pluginu a sadu capabilities; každá změna vyžaduje nové potvrzení.

## Co plugin nikdy nedostane

- přístup k DOM aplikace ani k jejím proměnným,
- cookies ani `localStorage` aplikace (frame má vlastní origin),
- libovolný shell příkaz — shell je jen deklarovaná akce v manifestu,
- soubory ani cesty k nim, dokud nebude existovat explicitní capability,
- síť v `sandboxed-ui`; `network` je jen pro `trusted-worker`.

## Jak host kontroluje zprávy

Každý frame dostane nonce. Host přijímá zprávu jen když:

1. přišla z `iframe.contentWindow`, od kterého ji čekal,
2. má platný nonce a odpovídá schématu protokolu,
3. požaduje jen capability, kterou má plugin v manifestu a uživatel odsouhlasil.

`settings:set` přijímá pouze klíče deklarované v `contributes.settings`.

## Vizuální izolace

Panel nedědí CSS aplikace. Host vkládá `--t3-background`, `--t3-foreground`, `--t3-border`, `--t3-accent` a při změně tématu je aktualizuje in-place; panel poslouchá `theme` událost a nereloaduje se.

## Co je mimo první verzi

Katalog, Git instalace, automatické aktualizace, custom editory, hooky, skills a mobilní správa pluginů.
