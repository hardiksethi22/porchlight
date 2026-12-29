# Design System — Porchlight

<!-- Quiet Hairline & Frosted Chrome -->

## Philosophy

Healthy infrastructure recedes into calm monochrome typography and crisp `1px` hairlines; only actionable issues (outages, drift, degraded probes, updates, fallback routes) earn warm amber or rose contrast. Frosted translucency (`backdrop-filter`) is reserved strictly for floating navigation and overlay chrome — never stacked on content cards or tables.

## Themes

Four supported themes controlled via `html[data-theme]`, preserving `>= 4.5:1` ink contrast:

| Theme | `--bg-canvas` | `--surface-card` | `--ink-1` | `--ink-2` | `--ink-3` |
|---|---|---|---|---|---|
| `graphite` (default) | `#0b0d11` | `#11141a` | `#f2f4f8` | `#b8c1d1` | `#8c96a8` |
| `obsidian` | `#050608` | `#0c0e12` | `#f4f5f7` | `#b4bac6` | `#8b92a1` |
| `warm-charcoal` | `#0f0e0c` | `#161411` | `#f5f2ed` | `#c6beb3` | `#9b9287` |
| `white` (Frost White) | `#f6f7f9` | `#ffffff` | `#111827` | `#475569` | `#64748b` |

## Surface Grammar

- **Floating chrome (frosted)**: `.glass-rail` (`blur(24px)`), `.glass-chrome` (`blur(20px)`), `.glass-popover` (`blur(24px)`), sheets/drawers/modals.
- **Content surfaces (flat matte)**: `.liquid-glass`, `.glass-tile`, `.glass-dock` — solid `--surface-card` with `1px solid var(--surface-border)`, zero `backdrop-filter`, zero conic rim glow.
- **Ledgers**: Open 4-column summary rows and toolbar strips sit directly on the canvas bounded by `border-y` or `border-b` `1px` hairlines.
- **Status pills**: `.pill-ok`, `.pill-warn`, `.pill-err` are reserved for state changes and warnings. Healthy repeated checks use quiet `.surface-chip` pills with a `6px` emerald dot.

## Typography & Measurements

- UI face: `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter Variable", "Inter", system-ui, sans-serif`.
- Data/code face: `"SF Mono", "JetBrains Mono Variable", "JetBrains Mono", ui-monospace` with `font-variant-numeric: tabular-nums`.
- Resource meters use crisp `2px–3px` linear progress bars with tabular percentages rather than circular gauge walls.

## Shell & Navigation

- Permanent collapsible left rail (`216px` / `64px`) with 3 groups / 9 workspace destinations.
- Slim `52px` sticky frosted topbar containing page title, Command Palette trigger (`⌘K`), Notification Control Center bell, Cluster Doctor, Privacy Mode (`⌘⇧P`), Settings, Refresh, and optional Sign Out.
- Mobile bottom navigation (4 destinations + `More` sheet).

## Accessibility & Performance

- Unlayered `*:focus-visible` ring (`2px solid var(--focus-ring)`).
- Strict `prefers-reduced-motion` and `prefers-reduced-transparency` overrides.
- `forced-colors: active` hairline fallbacks.
- Secondary pages and overlays (including `NotificationCenter`) are lazily code-split; main entry chunk stays under `500 kB`.
