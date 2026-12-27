---
name: BriefReady
description: Evidence-led project intake and brief workspace
colors:
  canvas: "#f6f5f1"
  paper: "#fffefa"
  paper-muted: "#f1f0eb"
  ink: "#242a31"
  ink-soft: "#53606b"
  ink-muted: "#5f6b74"
  navy: "#344d67"
  navy-strong: "#293f57"
  line: "#dfded8"
  line-strong: "#c9c9c2"
  confirmed: "#286342"
  confirmed-wash: "#eaf3ed"
  unclear: "#8b5b0c"
  unclear-wash: "#fbf2df"
  missing: "#934d4c"
  missing-wash: "#f7e9e7"
typography:
  body:
    fontFamily: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  title:
    fontFamily: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    fontSize: "1.875rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.035em"
  label:
    fontFamily: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    fontSize: "0.75rem"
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
  "10": "2.5rem"
  "12": "3rem"
---

# Design System: BriefReady

> **Round 3 note:** Keep the existing visual identity established by the dark-mode workspace in `src/styles/index.css` (`#0E0E10` canvas, `#141417` surfaces, `#ECECEF` ink, restrained Confirmed/Unclear/Missing accents). New Round 3 views (`/projects`, `/share/:token`, invalid routes, configuration notices) reuse existing surface, border, typography, and status components without introducing a competing theme.

## Overview

This is a scan of the incumbent BriefReady interface. The visual language is built from a warm light canvas, near-white work surfaces, dark slate text, restrained navy actions, thin neutral borders, and separate status colors. Layout and hierarchy rely on spacing, typography, borders, and tonal surfaces rather than imagery or prominent elevation.

The app uses one sans-serif stack throughout. Small uppercase eyebrow labels introduce sections; larger semibold headings identify page and panel hierarchy. Inputs and controls use clear labels, compact helper text, and visible focus treatment. The same component vocabulary carries across request intake, evidence review, and the generated brief workspace.

**Key Characteristics:**
- Light, neutral canvas with paper-like content panels.
- Navy for primary actions, active navigation, links, and focus accents.
- Confirmed, Unclear, and Missing use distinct green, amber, and muted red tokens, with text labels alongside color.
- Thin borders and compact corner radii define surfaces and controls.

## Colors

The palette uses a neutral canvas and paper base, slate ink, navy interaction accents, and three semantic status pairs. Values below are the CSS custom properties in `src/styles/index.css`.

### Primary
- **Workspace navy** (#344d67): Primary buttons, active tab underline, eyebrow accents, and focus outlines.
- **Strong navy** (#293f57): Hover state for primary buttons.

### Neutral
- **Canvas** (#f6f5f1): App shell and document header background.
- **Paper** (#fffefa): Main panels, fields, and active navigation surface.
- **Muted paper** (#f1f0eb): Secondary and quiet button hover surface.
- **Ink** (#242a31): Main text and headings.
- **Soft ink** (#53606b): Supporting copy and secondary text.
- **Muted ink** (#5f6b74): Hints, labels, and tertiary text. This token is selected to maintain at least 4.5:1 contrast on canvas, paper, muted paper, and status wash backgrounds.
- **Line** (#dfded8): Dividers, panel borders, and separators.
- **Strong line** (#c9c9c2): Input borders and stronger separators.

### Status
- **Confirmed** (#286342) with wash (#eaf3ed): Confirmed badge and positive status copy.
- **Unclear** (#8b5b0c) with wash (#fbf2df): Unclear badge and unresolved status.
- **Missing** (#934d4c) with wash (#f7e9e7): Missing badge and validation errors.

Other observed color literals: selection background `#dce5eb`; checklist and question checkbox accent `#52695d`; print output uses white backgrounds and dark text (`#1f2933`, `#26323d`). These are local values, not theme tokens.

## Typography

**Display / Body / Label Fonts:** Inter followed by the system UI stack (`Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`). No separate display face is used. Headings are semibold with tight negative tracking; body and support text use regular or medium weights and readable line heights.

### Hierarchy
- **Page title** (600, 1.875rem mobile / 2.15rem from `sm`, -0.035em): Page title in `SectionHeader`.
- **Panel title** (600, 1rem or 1.125rem, -0.02em): Section and card headings.
- **Body** (400, 0.875rem, commonly 1.5rem line height): Descriptions, brief text, and evidence.
- **Label** (500–600, 0.75rem): Form labels and compact controls.
- **Eyebrow** (600, 0.75rem or smaller, uppercase, 0.12–0.17em tracking): Section context and numbered workflow markers.
- **Metadata** (0.6875–0.75rem): Counts, source offsets, hints, and status details.

## Layout

The shell is a full-height canvas. At the `lg` breakpoint it becomes a two-column grid with a 248px sidebar and a min-width-safe content column. The sidebar is hidden below `lg`; a compact top header and horizontally scrollable navigation are shown instead. The header is at least 68px tall. Main content is centered with a 1160px maximum width.

Main content uses 16px horizontal padding and 32px vertical padding by default, 28px/40px from `sm`, and 40px/48px from `lg`. The app shell uses Tailwind's 4px spacing base. Common vertical group gaps are 8px, 12px, 16px, 20px, 24px, and 32px. Cards and panels generally use 16px padding, increasing to 24px at `sm`; the request form reaches 28px at `lg`.

Observed responsive breakpoints follow Tailwind defaults: `sm` 640px, `md` 768px, and `lg` 1024px. `sm` commonly changes stacked actions and metadata into rows, increases panel padding, and changes heading size. `md` appears in review content. `lg` reveals the sidebar and wider shell gutters. Flexible grids use `minmax(0, 1fr)` to allow text columns to shrink without forcing overflow. Some long workspace lists and evidence sections wrap and stack on narrow screens.

Print uses A4 with 16mm vertical and 15mm horizontal page margins. Navigation and editing controls are hidden; print-only text replaces controls, and content panels lose borders, backgrounds, and clipping.

## Elevation & Depth

The interface is primarily flat and uses border and background changes to separate content. The active desktop navigation item has a subtle 1px vertical offset shadow: `0 1px 1px rgba(30,35,40,0.04)`. No broader shadow scale is defined.

## Shapes

Most cards, buttons, fields, and navigation items use the 6px `rounded-md` radius. Status badges and the readiness indicator use fully rounded ends. Borders are generally 1px solid using `line`; form controls commonly use the stronger line. Section content is separated by horizontal rules and `divide-y` borders rather than raised cards. Text areas are vertically resizable.

## Components

- **Navigation:** Three numbered workflow destinations. Desktop uses a vertical full-width list in the 248px sidebar; mobile uses a horizontally scrollable row. Active items use a paper fill and dark ink; inactive items use soft or muted ink and a paper hover fill. Current page is exposed with `aria-current="page"`.
- **Buttons:** 40px minimum height, 16px horizontal and 8px vertical padding, 6px radius, 14px medium text. Primary is navy with white text and changes to strong navy on hover. Secondary is paper with a strong neutral border and muted-paper hover. Quiet is transparent with soft ink and muted-paper hover. Disabled controls lower opacity and use muted text or background.
- **Inputs:** Label and optional hint sit above the control. Text inputs are at least 40px high; text areas are at least 208px high. Controls use paper fill, a 1px strong-line border, 6px radius, and navy focus border. Text areas can resize vertically. The shared input components define hover border changes; page-local fields often use a simpler border and focus treatment.
- **Status badges:** Compact, 24px minimum-height pills with a 1px semantic border, matching wash, semantic text color, and explicit status wording.
- **Panels and cards:** Paper backgrounds, 1px line border, 6px radius. Standard padding is 16px, commonly 24px on larger screens. Headers use a bottom rule and spacing before content.
- **Section header:** Eyebrow, page title, and description grouped at left; optional action sits to the right from `sm`. A bottom border separates it from page content.
- **Tabs:** Underlined tab row with 40px minimum target height. Selected tab uses navy underline and ink text; unselected tabs use muted ink and gain ink text on hover.
- **Evidence detail:** Native disclosure elements reveal exact quotes, validation state, and source offsets. Quotes use a left rule and preserve wrapping.
- **Brief workspace:** Editable document, checklist, questions, and notes use bordered paper sections. Generated content and user-authored edits are labeled separately. Print-specific text is rendered in place of editing controls.

## Do's and Don'ts

### Do:
- **Do** use the existing canvas, paper, ink, navy, and semantic status tokens for new UI.
- **Do** preserve the 6px rounded control and panel shape, 1px neutral borders, and observed spacing scale.
- **Do** pair semantic status colors with their Confirmed, Unclear, or Missing text labels.
- **Do** keep responsive layouts fluid between the observed 640px, 768px, and 1024px breakpoints.
- **Do** keep focus visible with the 2px navy outline and 2px offset defined globally for buttons, inputs, and textareas.

### Don't:
- **Don't** introduce a new typeface, palette, radius scale, or shadow system without a specific justified improvement.
- **Don't** rely on status color alone to communicate meaning.
- **Don't** add decorative elevation to replace the existing border and tonal hierarchy.
- **Don't** assume every local form field is identical: shared `TextInput` and `TextAreaField` styles differ from several fields authored inside the brief workspace.
