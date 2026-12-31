# Design System — Porchlight

<!-- Quiet Hairline & Frosted Chrome -->

## Philosophy

Healthy infrastructure recedes into calm monochrome typography and crisp `1px` hairlines; only actionable issues (outages, drift, degraded probes, updates, fallback routes) earn warm amber or rose contrast. Frosted translucency (`backdrop-filter`) is reserved strictly for floating navigation and overlay chrome — never stacked on content cards or tables.

## Themes

Five supported themes controlled via `html[data-theme]`, preserving `>= 4.5:1` ink contrast:

| Theme | `--bg-canvas` | `--surface-card` | `--ink-1` | `--ink-2` | `--ink-3` | `--accent` |
|---|---|---|---|---|---|---|
| `graphite` (default) | `#0b0d11` | `#141820` | `#f2f4f8` | `#b8c1d1` | `#9aa6ba` | `#a5caff` |
| `obsidian` | `#050608` | `#0e1015` | `#f4f5f7` | `#b4bac6` | `#9b9fac` | `#c1c5ff` |
| `warm-charcoal` | `#0f0e0c` | `#1b1814` | `#f5f2ed` | `#c6beb3` | `#afa394` | `#f3c58e` |
| `white` (Frost White) | `#f6f7f9` | `#ffffff` | `#111827` | `#475569` | `#52627a` | `#234faa` |
| `old-house` | `#17120f` | `#27211c` | `#fff2d9` | `#e1ceb4` | `#c0ac93` | `#ffcd80` |

Old House uses oak grain on the shell, brass hardware, serif headings and matte data
surfaces. Its Overview illustration loads separately from telemetry. The door,
hearth and telephone are native buttons. Reduced motion keeps the scene static
between interactions. Tailmesh draws sagging wires along the actual selectable
paths, retaining the normal status colors and dashes. The moving highlight traces
a selection, not traffic volume, and never runs along blocked links.

## Surface Grammar

- **Floating chrome (frosted)**: `.glass-rail` (`blur(24px)`), `.glass-chrome` (`blur(20px)`), `.glass-popover` (`blur(24px)`), sheets/drawers/modals.
- **Content surfaces (flat matte)**: `.liquid-glass`, `.glass-tile`, `.glass-dock` — solid `--surface-card` with `1px solid var(--surface-border)`, zero `backdrop-filter`, zero conic rim glow.
- **Ledgers**: Open 4-column summary rows and toolbar strips sit directly on the canvas bounded by `border-y` or `border-b` `1px` hairlines.
- **Controls**: Use the theme accent for selected destinations, `.workspace-link` for secondary navigation and `.workspace-primary` for the main action. Use `.glass-segment` with `aria-pressed` for mutually exclusive views.
- **Status pills**: `.pill-ok`, `.pill-warn`, `.pill-err` are reserved for state changes and warnings. Healthy repeated checks use quiet `.surface-chip` pills with a `6px` emerald dot.

## Typography & Measurements

- UI face: `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter Variable", "Inter", system-ui, sans-serif`.
- Data/code face: `"SF Mono", "JetBrains Mono Variable", "JetBrains Mono", ui-monospace` with `font-variant-numeric: tabular-nums`.
- Resource meters use crisp `2px–3px` linear progress bars with tabular percentages rather than circular gauge walls.

## Shell & Navigation

- Permanent collapsible left rail (`216px` / `64px`) with 3 groups / 9 workspace destinations.
- `60px` frosted topbar with title, Command Palette (`⌘K` or `/`), notification bell and grouped workspace controls. Read-only workspaces show Logs instead of Terminals.
- Mobile bottom navigation (4 destinations + `More` sheet). On narrow phones, quick access scrolls independently of page swipes.
- Overview separates pending and standby services from outages. Missing readings use an em dash rather than a misleading zero.

## Accessibility & Performance

- Unlayered `*:focus-visible` ring (`2px solid var(--focus-ring)`).
- Native dialogs contain focus in Search and mobile navigation, then restore it on close. Page entrances last `180ms` and release their transform before interaction.
- Strict `prefers-reduced-motion` and `prefers-reduced-transparency` overrides.
- `forced-colors: active` hairline fallbacks.
- Secondary pages and overlays (including `NotificationCenter`) are lazily code-split; main entry chunk stays under `500 kB`.
