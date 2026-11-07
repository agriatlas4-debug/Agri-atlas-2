# Dashboard structure

The dashboard is a small multi-page static site. There is no build step: the
browser loads each page's ES module directly, and `pi/server.py` serves the
templates and assets from this directory.

```
web/
├── templates/
│   ├── index.html      Overview
│   ├── monitoring.html Monitoring
│   ├── controls.html   Controls
│   ├── health.html     Camera & plant health
│   ├── stock.html      Stock
│   ├── alerts.html     Alerts
│   ├── analytics.html  Analytics
│   ├── users.html      Users
│   ├── settings.html   Settings
│   └── 404.html        Not-found page
├── assets/
│   ├── css/
│   │   ├── tokens.css      colours, dark theme, radii, shadows
│   │   ├── base.css        reset, typography, helpers, skip link
│   │   ├── layout.css      shell, sidebar, top bar, grids, breakpoints
│   │   └── components.css  cards, cycle, tiles, tables, forms, charts
│   ├── img/favicon.svg
│   └── js/
│       ├── core/
│       │   ├── config.js      stages, sensor channels, spec, nav, scenarios
│       │   ├── state.js       localStorage state + runtime readings
│       │   ├── spec.js        stage/range/classification helpers
│       │   ├── api.js         HTTP JSON feed, simulator, AI forecast, vision
│       │   ├── socket.js      WebSocket live feed (reconnect + HTTP fallback)
│       │   ├── rules.js       automation rules R1–R7
│       │   ├── live.js        read → classify → rules → save → refresh
│       │   ├── charts.js      SVG line chart
│       │   ├── ui.js          DOM/format/icon/toast helpers
│       │   ├── components.js  shared cards (tiles, cycle, camera, AI …)
│       │   ├── shell.js       sidebar, top bar, clock, mobile menu
│       │   ├── actions.js     delegated click/change handlers
│       │   ├── refresh.js     small refresh bus
│       │   └── boot.js        mount a page and start the live loop
│       └── pages/
│           ├── overview.js
│           ├── monitoring.js
│           ├── controls.js
│           ├── health.js
│           ├── stock.js
│           ├── alerts.js
│           ├── analytics.js
│           ├── users.js
│           └── settings.js
└── README.md
```

## Adding or changing a page

1. Add the page key, label, icon and href to `PAGES` in `core/config.js`.
2. Create `pages/<key>.js`. Export nothing; call `bootPage("<key>", { render, actions })`.
   `render` returns the page HTML. `actions` maps button IDs to handlers and is
   optional.
3. Add `templates/<key>.html` with the shared shell markup (copy an existing
   page) and a `<script type="module" src="/assets/js/pages/<key>.js">` tag.
4. Add the clean URL to `PAGES` in `pi/server.py`.

`bootPage` seeds 24 h of history, renders the page immediately, then starts the
live WebSocket feed (fallback: HTTP poll every `settings.interval` seconds) and
refreshes only live pages (overview, monitoring, controls, alerts, analytics) to
avoid wiping forms on other pages.

## Conventions

- Keep shared logic in `core/`; page modules should mostly be HTML templates.
- Use absolute `/assets/...` URLs in templates; clean page URLs are not nested.
- Import only the helpers a page uses.
- Use `esc()` for anything user-supplied that goes into HTML.
- Add `type="button"` to buttons inside forms unless they should submit.
