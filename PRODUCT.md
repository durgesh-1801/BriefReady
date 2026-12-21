# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary users are freelancers and small studios scoping client work. Agency and project teams reviewing incoming requests are secondary users.

## Product Purpose

BriefReady converts unstructured client requests into evidence-backed, editable project briefs. Its success outcome is a brief ready to edit and share, with open decisions surfaced. Fewer unsupported assumptions in project briefs and faster client intake and clarification before estimating or starting work are secondary product goals, not measured performance claims.

## Positioning

BriefReady keeps findings grounded in the client's original request: Confirmed and Unclear findings are tied to exact source evidence, while Missing decisions are surfaced without presenting them as client-stated facts. Core principle: "No quote, no claim."

## Operating Context

Users paste a client request into a browser-based workspace, review its evidence-backed Confirmed and Unclear findings and Missing decisions, then edit a project brief, deliverables checklist, and prioritised client questions before estimating or starting work. The workspace can be copied or exported for sharing.

## Capabilities and Constraints

- Classifies findings as Confirmed, Unclear, or Missing.
- Produces an editable brief, deliverables checklist, prioritised client questions, and readiness indicator.
- Provides Markdown copy and download, plus browser print options.
- Runs as a browser-only application using React, TypeScript, Vite, and Tailwind CSS.
- Core application use does not require an AI API, backend, database, or signup.
- Product goals about fewer unsupported assumptions and faster intake are not measured performance claims.

## Brand Commitments

- Product name: BriefReady.
- Core principle: "No quote, no claim."
- Preserve the existing visual identity unless a specific improvement is justified.

## Evidence on Hand

- Existing implementation in `src/`, including request intake, analysis review, editable brief, checklist, question workspace, and export functionality.
- Sample client requests in `src/data/sampleRequests.ts` and deterministic analysis fixtures in `tests/fixtures/goldenRequests.ts`.

## Product Principles

- Keep Confirmed and Unclear findings grounded in exact source evidence.
- Surface unresolved and missing decisions for client clarification.
- Make the resulting brief and supporting workspace editable.
- Do not present product goals as measured performance claims.
