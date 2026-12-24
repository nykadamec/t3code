# Manifest pluginu

Soubor `t3-plugin.json` v kořeni složky pluginu. Známé pole jsou níže; neznámá pole jsou při čtení ignorována, aby se dal manifest napsaný pro novější T3 Code aspoň zobrazit.

| Pole                                                   | Typ                                                 | Povinné                   | Význam                                                                    |
| ------------------------------------------------------ | --------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------- |
| `id`                                                   | string                                              | ano                       | `^[a-z0-9][a-z0-9._-]*$`, max 128; zároveň název složky v aktivní složce pluginů |
| `name`                                                 | string                                              | ano                       | Zobrazovaný název, 1–160 znaků                                            |
| `version`                                              | string                                              | ano                       | semver, např. `1.2.0`                                                     |
| `apiVersion`                                           | `1`                                                 | ano                       | Verze Plugin API; vyšší hodnotu host odmítne s „needs a newer T3 Code“    |
| `execution`                                            | `declarative` \| `sandboxed-ui` \| `trusted-worker` | ne, výchozí `declarative` | Nejvyšší oprávnění, které plugin potřebuje                                |
| `capabilities`                                         | pole `settings:own` \| `network` \| `shell:run`     | ne, výchozí `[]`          | Oprávnění, která uživatel odsouhlasí při zapnutí                          |
| `main`                                                 | cesta k `.js`/`.mjs`                                | jen pro `trusted-worker`  | Vstup workeru                                                             |
| `description`, `author`, `homepage`, `icon`, `$schema` | string                                              | ne                        | Prezentace v seznamu a detailu                                            |
| `contributes`                                          | objekt                                              | ne, výchozí `{}`          | Co plugin přidává                                                         |

## `contributes`

### `settings`

Mapa `klíč → pole`. Typ pole: `boolean`, `text` (s `multiline`, `maxLength`), `number` (s `min`, `max`) nebo `select` (s `options`). Každé má `title`, volitelné `description` a `default`.

### `settingsPages`

Pole stránek. Každá má `id`, `title`, volitelné `icon` a `order`, a `sections[].rows[]`. Řádek je buď `{ type: "setting", key }`, `{ type: "markdown", markdown }`, nebo `{ type: "action", title, command }`. Stránka se renderuje nativními komponentami T3 Code a objeví se v sidebaru Settings ve skupině Extensions.

### `panels`

Pole `{ id, title, entry, icon?, description? }`. `entry` je HTML soubor v izolovaném frame. Panel se otevírá z „Open a surface“ v Right panelu a **nemá klávesovou zkratku**.

### `commands`

Pole `{ id, title, action? | handler?, result? }`. `action` je buď `{ type: "shell", command, cwd: "plugin" }` (vyžaduje `shell:run`), nebo `{ type: "open-url", url }`. `handler` odkazuje na export ze `main`/kódu a vyžaduje alespoň `sandboxed-ui`.

## Pravidla profilu

- `panels` a `handler` vyžadují min. `sandboxed-ui`.
- `main`, `network` a `shell:run` vyžadují `trusted-worker`.
- Kód a panely potřebují `settings:own`, aby četli nastavení.
- Shell smí být jen deklarovaná akce v manifestu; kód ji nesmí spustit sám.

Validace hlásí všechny problémy najednou (duplicitní id, neznámý klíč v řádku, chybějící capability apod.), aby je stránka pluginu mohla vypsat.
