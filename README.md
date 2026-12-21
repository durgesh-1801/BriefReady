# BriefReady

BriefReady turns unstructured client requests into clear, editable project briefs. It separates specific requirements from vague wording and missing decisions, while preserving exact source evidence for every Confirmed or Unclear finding.

## Architecture

- `src/engine/` contains deterministic, framework-independent segmentation, extraction, evidence validation, checklist, contradiction, and question-generation modules. `analyzeRequest()` is the public orchestration entry point.
- `src/components/` contains reusable controls, status labels, navigation, and layout primitives.
- `src/pages/` contains the New Analysis, Analysis Review, and Generated Brief page foundations.
- `src/styles/index.css` defines Tailwind CSS v4 integration, design tokens, base typography, and focus treatment.
- `src/App.tsx` owns the UI page selection and application shell composition.
- `tests/` contains Node.js tests for the engine and the immutable Round 1 golden request fixture.

The React interface does not implement or change analysis rules. Every Confirmed or Unclear requirement must remain backed by exact validated evidence. The MVP does not require an AI API, backend, or database.

## Development

Install dependencies with `npm install`, then use:

```sh
npm run dev      # Start the Vite development server
npm test         # Run the deterministic engine and golden request suites
npm run build    # Type-check and create a production build
npm run lint     # Run Oxlint
npm run preview  # Preview the production build
```

Tailwind CSS v4 is integrated through `@tailwindcss/vite`; the CSS entry imports `tailwindcss` directly. No Tailwind v3 configuration is used.
