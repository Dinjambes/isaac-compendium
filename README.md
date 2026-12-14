# <img src="icons/icon.svg" alt="Isaac Compendium icon" width="26" height="26" style="vertical-align: -4px;"> Isaac Compendium

A fast, lightweight, self-hostable lookup website for **The Binding of Isaac: Rebirth**, built with zero frontend frameworks and minimal server data egress.

## Screenshots

<p>
  <img src="docs/screenshots/color-grid.png" alt="Color Grid" width="260">
  <img src="docs/screenshots/item-inspector.png" alt="Item Inspector" width="260">
  <img src="docs/screenshots/filters.png" alt="Filters" width="260">
</p>

## Features

- **Complete 1,005-item database**: All Activated Collectibles (171), Passive Collectibles (549), Trinkets (188), Major Arcana & Reversed Tarot Cards (44), Playing & Special Cards (22), Left/Right/Other Runes (11), Soul Stones (17), and Other Consumables (3).
- **Sub-millisecond search**: Instant multi-token filtering across name, numeric/entity ID (`118`, `5.100.118`), pickup quote, description, item pools, transformations, colors, and common Isaac aliases (`dmg`, `flight`, `homing`, `reroll`, etc.).
- **Visual lookup tools for mid-run identification**:
  - **Icon Grid** (classic dense visual sprite wall with instant hover-to-preview & click-to-pin Inspector), **Cards**, and **List** views.
  - **Sprite Color filter**: Narrow down an unknown pedestal sprite by its dominant pixel-art colors.
  - **Item Pool filter**: Filter by all 24 normal/hard item pools (Treasure Room, Devil Room, Angel Room, Shop, Boss, Secret Room, Planetarium, etc.).
  - **Quality (Q0–Q4)** multi-select, **Transformation** set filter, and **DLC** filter.
  - **Pure-CSS pixel-art charge meters** for Activated Collectibles (zero extra image requests).
- **My Run & Transformation Tracker**: `Shift + Click` any item (or use the Inspector button) to add pickups to your current run (saved in `localStorage`) and monitor live progress toward all 15 Transformations (`Guppy`, `Conjoined`, `Bookworm`, `Spun`, `Seraphim`, `Leviathan`, etc.).
- **Debug console copy & Wiki.gg links**: 1-click copy for `giveitem c118` / `t57` / `k1` and direct links to the official `bindingofisaacrebirth.wiki.gg` pages.
- **Dark Basement & Aged Parchment themes** + keyboard shortcuts (`/`, `G`, `C`, `L`, `R`, `Esc`).
- **Phone Home Screen ready**: Built-in **Add to Home** header button, web app manifest, and custom app icons for iOS & Android.

## Performance & Self-Hosting Data Egress

This project is designed to be extremely cheap to self-host:

| Asset | Served From | Approx. Transfer (Gzipped) |
| --- | --- | --- |
| `index.html` + `css/styles.css` + `js/*.js` | Your host | ~12 KB |
| `data/items.json` (all 1,005 items + pools + transforms + colors) | Your host | ~74 KB |
| Item sprites (~200-byte lossless WebP icons) | External Wiki CDN (`static.wikia.nocookie.net`, `loading="lazy"`) | **0 KB from your host** |

- **First uncached visit**: under **~90 KB** total egress from your server.
- **Repeat visits**: near **0 KB** with standard HTTP caching (`ETag` / `Cache-Control`).
- **Why both wikis?**: Item data is synced from the actively maintained `wiki.gg` (Repentance+ accurate), while sprites load from Fandom's CDN (`static.wikia.nocookie.net`) because `wiki.gg` blocks direct image hotlinking (`403`).


## Running Locally

Because the site uses native ES modules and `fetch("data/items.json")`, serve the project root with any static HTTP server:

```powershell
# Using Python (built-in)
python -m http.server 8080

# Or using Node.js
npx serve .
```

Then open `http://localhost:8080`.

## Refreshing Wiki Data

To pull the latest wiki updates (descriptions, qualities, pools, or future Repentance+ patches) without needing Playwright or a browser, set up the local virtual environment once and run the sync script:

```powershell
# One-time setup
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt

# Sync latest wiki data
.\.venv\Scripts\python.exe scripts/sync_data.py
```

By default, `sync_data.py` reuses cached sprite colors from the existing `data/items.json` so re-syncs finish in a few seconds. Pass `--resample-colors` to re-analyze all sprites or `--no-colors` to skip color sampling.

## Self-Hosting Tips

Any static file server works out of the box (Nginx, Caddy, Apache, Cloudflare Pages, GitHub Pages, or a Raspberry Pi). Enable `gzip`/`brotli` compression and cache `data/items.json` with `ETag` (or `Cache-Control: public, max-age=86400`):

```caddyfile
# Example Caddyfile
isaac.yourdomain.com {
    root * /var/www/isaac-compendium
    encode zstd gzip
    file_server
}
```

## License

Source code is licensed under the [MIT License](LICENSE). Game data and sprites originate from [The Binding of Isaac: Rebirth Wiki (wiki.gg)](https://bindingofisaacrebirth.wiki.gg/wiki/Binding_of_Isaac:_Rebirth_Wiki) ([CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/)) and the [Fandom Wiki](https://bindingofisaacrebirth.fandom.com/wiki/Binding_of_Isaac:_Rebirth_Wiki) ([CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/)). Game content and materials are trademarks and copyrights of their respective publisher and its licensors.
