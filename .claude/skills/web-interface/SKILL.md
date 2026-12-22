---
name: web-interface
description: Legacy PC hardware budget (2.96 GB RAM / 64 MB VRAM / HDD), keyboard/scanner-first Librarian Mode, mobile-first Student Mode, label printing, and Turkish tr-TR accessibility standards.
---

# Web Interface, Legacy Performance & Label Printing

This skill governs `apps/farabi-web` (React + Vite + Tailwind CSS).

## 1. Legacy Hardware Performance Budget (Non-Negotiable)
The pilot library client PC runs an Intel Core 2 Duo E8400 with **2.96 GB usable RAM, 64 MB VRAM, and an HDD**.
- **Forbidden CSS/Rendering Patterns:**
  - Never use `backdrop-filter: blur()` or glassmorphism effects.
  - Never use continuous/infinite CSS animations, parallax effects, or heavy multi-layered `box-shadow`s.
  - Never render unpaginated tables or load hundreds of DOM rows at once; always use server-side pagination (`limit <= 100`).
- **Bundle & Code-Splitting Discipline:**
  - Lazy-load (`React.lazy` + dynamic `import()`) heavy optional modules such as charts, Excel import/export (`xlsx` / SheetJS), and PDF/print label generators so the initial login & circulation bundle stays minimal.
  - Avoid adding heavy UI component libraries when clean Tailwind CSS primitives suffice.

## 2. Dual UX Modes
- **Librarian Mode (Keyboard & Scanner-First):**
  - Optimized for rapid desk circulation: **2 scans + Enter** (scan student card → scan book asset code → confirm checkout/return) without touching the mouse.
  - Clear focus indicators, audio/visual feedback on scan success or error, and instant keyboard shortcuts (`F2` / `Esc` to reset desk).
- **Student Mode (Mobile-First):**
  - Responsive layout tailored for Android WebView and phones: catalog search, active loans with due-date countdowns, reservation status, and high-contrast Digital Student Card (`QR` + `Code 128`).

## 3. Browser-Printable Barcode & Spine Labels
- Support generating and printing directly from the browser (`@media print` CSS):
  - **Asset Labels:** `Code 128` barcode + `asset_number` + short book title.
  - **Spine Labels:** Dewey classification + author/title cutter code.
- Support **two print layouts**:
  1. **A4 sticker sheet** (multi-column grid with exact mm margins).
  2. **50 × 30 mm thermal label roll** (`@page { size: 50mm 30mm; margin: 0; }`).

## 4. Localization, Theme & Accessibility
- **Language & Formatting:** All end-user UI text, validation messages, and labels must be in **Turkish (`tr-TR`)** using `DD.MM.YYYY` date format.
- **Theming:** Support Light and Dark mode with **WCAG AA** contrast ratios (high contrast for both CRT/TN legacy monitors and mobile screens).
- **Semantics & Testability:** Every interactive control, input, and status badge must have semantic HTML, Turkish `aria-label` attributes where needed, and stable `data-testid` attributes for Playwright E2E tests.
- **Dialogs:** Build every modal on `ModalDialog` (`apps/farabi-web/src/components/ModalDialog.tsx`); it owns focus, Tab, `Esc` and focus return. Pass `busy` while saving and `returnFocusRef` when the opener disappears (e.g. a menu item). Add new dialogs to `tests/e2e/modal-dialogs.spec.ts`.
- **Contrast:** Never dim text with `opacity` or translucent colors; use the theme's text tokens. `tests/e2e/color-contrast.spec.ts` checks the login and desk screens with axe.
- **Content-Security-Policy:** No inline `<script>`/`<style>`, no `eval`, no other hosts. The policy lives in `docker/nginx/security-headers.conf` and `vite preview` reads the same file.
