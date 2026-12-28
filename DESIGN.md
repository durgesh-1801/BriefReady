---
name: BriefReady
description: Evidence-led project intake and brief workspace
colors:
  canvas: "#0E0E10"
  sidebar: "#111113"
  paper: "#141417"
  paper-muted: "#1A1A1E"
  ink: "#ECECEF"
  ink-soft: "#B4B4BC"
  ink-muted: "#8A8A91"
  navy: "#ECECEF"
  navy-strong: "#DCDCE0"
  line: "#222225"
  line-strong: "#323236"
  confirmed: "#4E8A6E"
  confirmed-wash: "#141417"
  unclear: "#D49A4A"
  unclear-wash: "#141417"
  missing: "#C26458"
  missing-wash: "#141417"
typography:
  body:
    fontFamily: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.5
  title:
    fontFamily: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    fontSize: "1.375rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.025em"
  label:
    fontFamily: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    fontSize: "0.8125rem"
    fontWeight: 500
rounded:
  md: "0.375rem"
spacing:
  "2": "0.5rem"
  "3": "0.75rem"
  "4": "1rem"
  "5": "1.25rem"
  "6": "1.5rem"
  "7": "1.75rem"
  "8": "2rem"
---

# Design System: BriefReady

> **Updated for v1.0.x:** Documents the shipped dark-mode workspace defined in `src/styles/index.css`. Print output switches automatically to a light A4 stylesheet (`#fff` surface, `#1f2933` / `#26323d` text).

## Overview

BriefReady uses a calm, high-contrast dark workspace designed for reading verbatim client requests alongside source-linked requirements. Layout and hierarchy rely on subtle surface steps, thin neutral borders, tight monospace metadata, and restrained semantic accents — never heavy elevation or decorative gradients.

New views (`/projects`, `/auth/*`, `/share/:token`, invalid routes, and configuration notices) reuse this exact surface, border, typography, and status vocabulary.

**Key Characteristics:**
- Near-black neutral canvas (`#0E0E10`) with stepped sidebar (`#111113`) and paper (`#141417`) surfaces.
- High-contrast off-white primary actions and ink (`#ECECEF`).
- Confirmed, Unclear, and Missing use muted green, amber, and coral-red accents paired with explicit text labels (and dots where helpful).
- Thin 1px borders (`#222225` / `#323236`) and compact 6px radii (`rounded-[6px]` / `rounded-md`).

## Colors

Tokens below match the `@theme` block in `src/styles/index.css`:

### Neutrals & Surfaces
- **Canvas** (`--color-canvas`, `#0E0E10`): App shell main background and form input surfaces.
- **Sidebar** (`--color-sidebar`, `#111113`): Desktop navigation sidebar and subtle section header strips.
- **Paper** (`--color-paper`, `#141417`): Panels, cards, banners, and document surfaces.
- **Muted paper** (`--color-paper-muted`, `#1A1A1E`): Hover and disabled control surfaces.
- **Ink** (`--color-ink`, `#ECECEF`): Primary text, headings, primary buttons, and focus outlines.
- **Soft ink** (`--color-ink-soft`, `#B4B4BC`): Supporting body copy, quotes, and editable brief text.
- **Muted ink** (`--color-ink-muted`, `#8A8A91`): Hints, labels, placeholders, timestamps, and tertiary metadata (`5.06–5.62:1` on all dark surfaces).
- **Line** (`--color-line`, `#222225`): Dividers, panel borders, and default control borders.
- **Strong line** (`--color-line-strong`, `#323236`): Hover borders, quote rules, and stronger separators.

### Primary Accent Aliases
- **Primary / Navy** (`--color-navy`, `#ECECEF`): High-contrast primary button fill and emphasized interactive labels.
- **Primary hover / Strong navy** (`--color-navy-strong`, `#DCDCE0`): Hover state for primary buttons.

### Semantic Status
- **Confirmed** (`--color-confirmed`, `#4E8A6E`) on `#141417` (`4.54:1`) / `#0E0E10` (`4.76:1`): Verified evidence, saved state, and cloud workspace badges.
- **Unclear** (`--color-unclear`, `#D49A4A`) on `#141417` (`7.46:1`) / `#0E0E10` (`7.82:1`): Vague wording, stale analysis, conflicts, and human-review indicators.
- **Missing** (`--color-missing`, `#C26458`) on `#141417` (`4.60:1`) / `#0E0E10` (`4.83:1`): Missing decisions and destructive actions. Error banner copy uses `#D48379` (`6.41:1` on `#141417`) for extra legibility.

> **Known cleanup debt:** Many components still reference these exact hex values inline rather than via Tailwind `@theme` utility classes (`bg-canvas`, `bg-paper`, `text-ink`, `border-line`). New code should prefer the `@theme` tokens when convenient; a dedicated token-migration pass is tracked separately.

### Print Colors
A4 print styles switch to `color-scheme: light` with `#fff` backgrounds and `#1f2933` / `#26323d` text.

## Typography

- **Sans stack** (`--font-sans`): `Inter`, falling back to system UI sans-serif.
- **Mono stack** (`--font-mono`): `JetBrains Mono`, falling back to system monospace.
  - Note: Neither webfont is currently bundled via `@font-face` or external `<link>`, so browsers render the system fallback. Self-hosting subsetted WOFF2 files (preserving strict CSP) is a separate future enhancement.

### Hierarchy
- **Page title:** `22px`, weight `600`, tracking `-0.025em`.
- **Section / card heading:** `14px–16px`, weight `600`, tracking `-0.015em` to `-0.02em`.
- **Body & form controls:** `13px`, weight `400–500`, `leading-5` or `leading-6`.
- **Eyebrow labels:** `10px` monospace, uppercase, tracking `0.12–0.14em`, `#8A8A91`.
- **Metadata & timestamps:** `11px` monospace with `tabular-nums`.

## Layout

- **App shell:** Two-column grid from `lg` (`1024px`) with a `232px` sidebar and `minmax(0, 1fr)` content column. Below `lg`, a compact sticky-free header shows brand, `Projects`, compact section counter, optional `MobileAccountMenu`, and concise `New / Review / Brief` navigation tabs (full `aria-label`s preserved).
- **Main column:** Centered `max-w-[1280px]` with `px-4 py-6` (`sm:px-6 sm:py-7 lg:px-8 lg:py-8`).
- **Projects grid:** `grid-cols-1 md:grid-cols-2 xl:grid-cols-3` with `min-w-0` protections so `1024px` stays overflow-free.
- **Analysis review:** Side-by-side split (`lg:grid-cols-2`) pairing the source request with filterable findings.
- **Generated brief:** Editable brief document with a sticky `300px` evidence inspector rail from `lg`.
- **Print:** A4, `16mm 15mm` margins; hides navigation, buttons, inputs, textareas, and selects while exposing print-only document text.

## Elevation & Depth

Surfaces stay flat and rely on stepped dark fills and `1px` borders. Only the floating `MobileAccountMenu` popover uses `shadow-lg`.

## Shapes & Focus

- Controls, cards, and panels use `6px` border radius (`rounded-[6px]`). Small inline badges/tags use `4px` (`rounded-[4px]`).
- Global `:focus-visible` rule in `src/styles/index.css` sets `outline: 2px solid var(--color-ink); outline-offset: 2px`.
- Interactive targets should be at least `24×24 CSS px` (WCAG 2.2 SC 2.5.8 AA); standard buttons use `min-h-9` (`36px`).

## Components

- **Button (`src/components/Button.tsx`):** `primary` (`#ECECEF` fill / `#0E0E10` ink), `secondary` (`#141417` fill / `#222225` border), and `quiet` (transparent / `#8A8A91` ink).
- **StatusBadge (`src/components/StatusBadge.tsx`):** `24px` min-height chip with dot, border, and explicit `Confirmed` / `Unclear` / `Missing` label.
- **HeaderSaveStatus (`src/components/AppShell.tsx`):** Shows `Saving...`, `Saved` (with timestamp from `sm` up), `Save conflict`, or `Save failed`.
- **MobileAccountMenu (`src/components/AppShell.tsx`):** Compact `lg:hidden` popover showing the signed-in email and `Sign out`, supporting `Escape` and outside-click dismissal with focus restoration.
- **ErrorBoundary (`src/components/ErrorBoundary.tsx`):** Dark-theme fallback with safe recovery actions and no raw error internals exposed in production.

## Do's and Don'ts

### Do:
- **Do** preserve full `#8A8A91` (never opacity-dimmed `/50`, `/60`, `/80`, or parent `opacity-65`) on readable text, labels, and placeholders so contrast stays ≥ 4.5:1.
- **Do** pair semantic colors with explicit text labels and accessible names.
- **Do** maintain `"No quote, no claim."` visual separation between original request evidence, clarification answers, and user edits.
- **Do** keep `min-w-0` protections on flex/grid containers holding long emails, URLs, or project names.

### Don't:
- **Don't** re-introduce light-theme colors into interactive dark-mode screens.
- **Don't** rely on status color alone to communicate requirement state.
- **Don't** ship interactive buttons smaller than `24×24 CSS px`.
- **Don't** add unverified placeholder metrics or fabricate source quotations.
