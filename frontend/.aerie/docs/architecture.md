# Architecture — What does "doing a good job" mean here?

> This document defines the quality bar for this project. The reviewer agent
> evaluates code against this file. If it's not here, it's not a requirement.

## Principles

1. **Layers.**
   - `src/app/midi/` — the GP-5 pedal connection. `PedalConnection` is the
     interface; `WebMidiPedalConnection` is the only implementation today.
     **This is the only place that talks to the pedal.** Nothing outside
     `midi/` should touch `navigator.requestMIDIAccess` directly.
   - `src/app/auth/` — `AuthStore` (session state, signals), `AuthApi`
     (HTTP calls to the backend), `authGuard` (route protection),
     `authInterceptor` (attaches the Bearer token), plus the
     login/register page components.
   - `src/app/songs/`, and future `src/app/pedals/` — feature areas, one
     folder per domain concept, each with its own `*-page` components and
     any feature-local services.
   - `src/app/shared/` — cross-cutting UI (dark mode, language switcher)
     and anything reused by 2+ feature areas. Don't put feature-specific
     logic here.
   - Standalone components only — no NgModules.
2. **Dependencies.** Angular + Tailwind + Transloco + Three.js (only once a
   feature actually needs it — not installed speculatively) are the
   approved stack. No component library (Angular Material, PrimeNG, etc.)
   — every UI component here is bespoke Tailwind, for visual coherence with
   the product's own identity. Don't add a state-management library
   (NgRx/NgXs) — Angular signals are enough at this size.
2b. **Design system.** UI design goes through the `frontend-design` skill,
   which is installed as a Claude Code **plugin** (`frontend-design:frontend-design`).
   It is not under `~/.claude/skills`, so check the session's skill listing,
   not the filesystem. For `sdd=1` UI features the `spec_author` loads it and
   writes a `## Visual direction` section into `specs/<name>/design.md`
   (palette as literal classes, type, layout per breakpoint, states, motion,
   copy). The implementer follows that section on any model, and the reviewer
   checks the markup against it. Keep documenting established conventions
   (spacing scale, color usage, component patterns) here as features land,
   so later specs start from them instead of re-deciding.

   **Established visual conventions (from feature 14, `gp5_preset_chain_visual_board`).**
   These are the literal class strings already in production; reuse them as
   starting points for any new colored-block UI rather than re-deciding the
   palette per feature.

   *Category palette* — one Tailwind class string per category index, taken
   from `src/app/pedals/chain-block-view.ts`'s `categoryStyle`:

   | idx | code  | class string |
   |-----|-------|--------------|
   | 0   | NR    | `bg-cyan-700 text-white dark:bg-cyan-600` |
   | 1   | PRE   | `bg-yellow-400 text-yellow-950 dark:bg-yellow-300` |
   | 2   | DST   | `bg-green-700 text-white dark:bg-green-600` |
   | 3   | N→S   | `bg-rose-600 text-white dark:bg-rose-500` |
   | 4   | AMP   | `bg-amber-500 text-amber-950 dark:bg-amber-400` |
   | 5   | CAB   | `bg-stone-600 text-stone-50 dark:bg-stone-500` |
   | 6   | EQ    | `bg-zinc-300 text-zinc-900 dark:bg-zinc-400` |
   | 7   | MOD   | `bg-violet-600 text-white dark:bg-violet-500` |
   | 8   | DLY   | `bg-sky-500 text-sky-950 dark:bg-sky-400` |
   | 9   | RVB   | `bg-blue-800 text-white dark:bg-blue-700` |
   | —   | neutral | `bg-transparent border border-dashed border-slate-400 text-slate-500 dark:border-slate-500 dark:text-slate-400` |

   *Block patterns* — the literal class strings used by the chain-strip
   (`src/app/pedals/chain-strip/chain-strip.html`) and chain-board
   (`src/app/pedals/chain-board/chain-board.html`):

   - Strip container: `flex w-full gap-0.5`.
   - Strip block: `{categoryStyle} flex-1 min-w-0 h-8 rounded-sm flex
     flex-col items-center justify-center gap-px overflow-hidden
     shadow-[inset_0_-2px_0_rgba(0,0,0,0.2)] font-semibold`; append
     ` opacity-40` when the chain entry's `enabled` is false. After
     feature 17 v6, each resolved block also renders a **mini-chassis
     silhouette** (1/4 scale of the same per-kind chassis used in the
     board) behind the v5 `<app-pedal-glyph>` + category-code overlay:
     stompbox uses the generic pedal silhouette, AMP the cab-with-grille,
     CAB the speaker-cab, EQ the 4-slider panel, RVB the 2×2 knob grid.
     The mini-chassis SVG primitives come from
     `src/app/playground/surfaces/chain-strip/chain-strip-variant-a.component.ts`
     (variant A winner). Unknown blocks render only the
     `chainBoard.unknown_short` (`?`) mark.
   - Board container: `relative z-10 grid grid-cols-5 gap-2` inside a
     `relative` section. After feature 17 v2, the grid is **always 5
     columns** at every breakpoint — the cable serpentine is what makes
     the signal flow read across the two rows of five; there is no
     `sm:` variant.
   - Board cable: serpentine SVG covering the whole section (`absolute
     inset-0 z-0 pointer-events-none w-full h-full text-slate-300
     dark:text-slate-600`, `viewBox="0 0 100 100"
     `preserveAspectRatio="none"`, `aria-hidden="true"`,
     `data-testid="chain-cable"`). The path (`M 5 25 H 92 C 96 25 96 75
     92 75 H 95`) enters at the left of the top row, traverses the top
     row rightward, wraps around the right edge, and exits as a short
     tail at the right of the bottom row.
   - Board cell (one per block, the only child is the button):
     `rounded-lg bg-slate-50 dark:bg-slate-900`. The cell is page-colored so
     a translucent dimmed/unknown block cannot show the cable through it.
   - Board block: `{style} relative flex h-28 w-full flex-col items-center
     rounded-lg px-1 pt-3.5 pb-1.5 text-center shadow-sm hover:brightness-110
     focus-visible:outline-2 focus-visible:outline-offset-2
     focus-visible:outline-slate-900 dark:focus-visible:outline-white
     transition-transform motion-reduce:transition-none` plus the category
     style; append `-translate-y-1 ring-2 ring-slate-900 ring-offset-2
     ring-offset-slate-50 dark:ring-white dark:ring-offset-slate-900` for the
     selected block (reflected as `aria-pressed="true"`); append ` opacity-40`
     when the entry's `enabled` is false.
   - Board block drawn parts (top to bottom, resolved only): the v6
     **product-photo-realism chassis SVG** (`viewBox="0 0 120 84"`,
     `pointer-events-none absolute inset-x-1 top-2 z-0 h-[68%] w-auto`,
     `aria-hidden="true"`, `data-testid="chassis-svg"`, drawn at the
     back of the block under the knob row + caption + glyph/code/title/
     footswitch). Per-kind primitives come from
     `src/app/playground/surfaces/chassis/chassis-variant-a.component.ts`
     (variant A winner):
     - **AMP** (`data-chassis-tolex`, `data-chassis-faceplate`,
       `data-chassis-handle`, `data-chassis-amp-grille`,
       `data-chassis-vent`, `data-chassis-screw`): dark tolex body +
       brushed aluminum faceplate + carrying handle + horizontal mesh
       grille + gold piping seams + 4 gold corner screws + LED.
     - **CAB** (`data-chassis-tolex`, `data-chassis-faceplate`,
       `data-chassis-handle`, `data-chassis-grille`, `data-chassis-cone`,
       `data-chassis-dustcap`, `data-chassis-screw`): dark tolex body +
       baffle inset + big speaker cone (with dust cap + highlight) +
       4 gold corner screws + brand plate.
     - **EQ** (`data-chassis-faceplate`, `data-slider`): dark brushed
       faceplate + 4 vertical sliders (each with track, tick mark and
       white cap) + bypass LED.
     - **stompbox / RVB**: v5 template stays — knob row
       (`flex h-2.5 items-center justify-center gap-1`,
       `PEDAL_GLYPHS[c].knobs` `[data-knob]` elements, each
       `relative size-2.5 rounded-full bg-black/40
       shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]` with a `h-1 w-px`
       indicator at `top-px left-1/2 -translate-x-1/2 bg-white/85`;
       RVB uses `grid grid-cols-2 gap-1` for the 2×2 layout); two top
       jacks (`absolute top-0 left-2 h-1 w-1.5 rounded-b-sm bg-black/30`
       and the same with `right-2`).
     State LED overlay (`absolute right-1.5 top-1.5 size-1.5 rounded-full
     z-20`, on/off classes same rule as the strip);
     `<app-pedal-glyph [categoryIndex]="c" svgClass="size-4" />`;
     code `<span class="mt-0.5 text-xs font-bold leading-none tracking-tight">`;
     FX title `<span class="mt-0.5 w-full text-[10px] leading-tight
     line-clamp-2 break-words">`; footswitch
     `<svg data-footswitch viewBox="0 0 12 12" class="mt-0.5 size-3"
     aria-hidden="true">` with two concentric circles (outer stroke at 0.6
     opacity, inner fill at 0.8 opacity).
   - LED dot: `absolute right-1.5 top-1.5 size-1.5 rounded-full`; enabled
     uses `bg-red-500 shadow-[0_0_6px_2px_rgba(239,68,68,0.7)]`, bypassed
     uses `bg-black/30` (the parent block also gets `opacity-40` for bypass).
     The LED renders only on resolved blocks, never on unknown/empty ones.
   - Pedal icons: in-house. Ten 16x16 SVG paths drawn with
     `fill="none" stroke="currentColor" stroke-width="1.5"
     stroke-linecap="round" stroke-linejoin="round"`, one per category
     index, plus a knob count (1-3) per category. Source of truth is
     `src/app/pedals/pedal-glyphs.ts` (PEDAL_GLYPHS, pinned by
     `pedal-glyphs.spec.ts`); the wrapper is `<app-pedal-glyph>` in
     `src/app/pedals/pedal-glyph/pedal-glyph.{ts,html}`. License: in-house
     (project license) — no third-party icon dependency. The chassis /
     palette / dimmed class are unchanged from feature 14; only the small
     category mark is new.
   - Row select control (every preset row): the right-hand cluster is
     `<div class="flex items-center gap-3">` containing a per-row export
     checkbox (`<input type="checkbox" class="size-4 accent-indigo-600">`,
     `data-testid="export-mark-<slot>"`, label `presetBrowser.export_label`,
     aria-label `presetBrowser.mark_for_export` with the row name) and the
     select/deselect toggle button. Toggle styling: not selected
     `rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white
     hover:bg-indigo-500 focus-visible:outline-2 focus-visible:outline-offset-2
     focus-visible:outline-indigo-600` with label `presetBrowser.select`;
     selected `rounded-md bg-white px-3 py-1.5 text-xs font-medium
     text-indigo-700 ring-1 ring-inset ring-indigo-600 hover:bg-indigo-50
     dark:bg-slate-900 dark:text-indigo-300 dark:ring-indigo-400
     dark:hover:bg-slate-800 focus-visible:outline-2
     focus-visible:outline-offset-2 focus-visible:outline-indigo-600` with
     label `presetBrowser.deselect`. No `aria-pressed` — the visible label
     already encodes the action.
   - Export marks: an in-memory multi-select (`PresetExportSelection`,
     `markedSlots: Signal<ReadonlySet<number>>`, root-provided) that toggles
     on row checkbox change and is replaced (never mutated) on every change.
     Marks are independent of `SelectedPresetStore`; toggling one never
     touches the other. No persistence across reloads, no export action.
   - Page layout (after feature 17 v6): **selected-only chips** along
     the top + a **main area** below. The full preset list is NEVER
     shown — only the presets currently in `PresetComparisonStore`
     render as compact chips (`data-testid="preset-chip-<slot>"`),
     each with slot number + name + a "×" control. A single "Browse
     presets" pill (`data-testid="browse-presets"`) sits at the end
     of the row (always visible). Clicking it opens a **picker
     overlay** (`data-testid="picker-backdrop"`, `picker-card`, rows
     `picker-row-<slot>`); activating a row adds the slot and closes
     the picker. Below the chips, the **main area** (`data-testid="main-area"`)
     renders the active preset's 5×2 chain board + (when a block is
     active) the right-side detail panel. WHEN the comparison set
     is empty, the main area shows a hint (`data-testid="main-empty"`)
     prompting the user to open the picker. The page is the header
     + chip row + main area; there is NO drawer, NO compact list,
     NO sticky toolbar, NO floating tab, NO no-selection fallback,
     NO indigo "Load test presets" filled button.
   - Block detail panel (after feature 17 v6): the v5 yellow callout
     (`data-testid="mapping-hypothesis"`) and the v6-draft quiet pill
     (`data-testid="detail-unverified-pill"`) are both REMOVED. The
     panel ends with a single **muted footnote paragraph**
     (`data-testid="detail-footnote"`, `text-[11px] text-slate-400
     dark:text-slate-500`) carrying the translated
     `presetBrowser.footnote_unverified` text — one line of small
     muted text, no border, no icon, no colour treatment. Markup
     adapted from `src/app/playground/surfaces/block-detail/block-detail-variant-c.component.ts`
     (variant C winner). The rest of the panel content (FX title,
     category label, on/off state, parameters grid, browse toggle,
     close button) is unchanged from feature 14.
   - Mock data (after feature 17 v6): `src/app/pedals/mock-presets.ts`
     exports `loadMockPresets(): Preset[]` returning six fixtures that
     cover all 10 categories, all three stompbox knob counts (1 / 3 / 5),
     AMP / CAB / EQ / RVB variants, and one preset with an empty chain.
     The "Cargar presets de prueba" **ghost link** lives in the page
     header (`src/app/app.html`) and feeds the data through the same
     `presets()` signal as the real pedal's `readPresets()`, so all
     derived signals (comparison, `activePreset`, `displayPreset`, etc.)
     react identically. No filled indigo button on the page; the
     header ghost link is the only entry point.
   - Breakpoint: `sm:` is **640px** in Tailwind v4 (not 1024px). Below it the
     board is still 5 columns × 2 rows; the chip row wraps to multiple
     lines and the picker overlay remains a centered card on top of the
     page.
   - Scroll-on-select: selecting a preset scrolls the `#boardSection` element
     into view (`scrollIntoView({ block: 'start', behavior })`, queued in a
     microtask from an `effect` in `preset-browser-page.ts`); `behavior` is
     `'smooth'` unless `prefers-reduced-motion: reduce` matches, then `'auto'`.
   - Verified manually (feature 14 T41, with Ricardo, 2026-09-29): no
     horizontal overflow at 375px and ≥1024px in light and dark mode, colors
     legible in both themes, bypassed dimming visible.
3. **Error handling.** API calls go through `AuthApi`-style services
   returning Promises (via `firstValueFrom`); callers catch and set a
   signal-based `error` state shown in the template — never an unhandled
   promise rejection or a silently swallowed error. `PedalConnection`
   methods throw; callers must catch and surface a user-facing message
   (especially "browser not supported").
4. **State/mutability.** Angular signals for all local/shared reactive
   state (see `AuthStore`, `DarkModeService`). No RxJS `BehaviorSubject`s
   for state that a signal already models well — RxJS stays scoped to
   actual streams (HTTP responses) and interop points.
5. **Multi-tenancy / auth.** The JWT lives in `AuthStore`, persisted to
   `localStorage`, attached to every request by `authInterceptor`. A 401
   response clears the store; `authGuard` then redirects to `/login` on the
   next protected navigation. Never read/write the raw token from anywhere
   except `AuthStore`.

## Data Flow

```
User action (template)
  -> component method (signals for local state)
  -> *Api service (HttpClient, only for backend calls) OR PedalConnection (only for pedal I/O)
  -> AuthStore / DarkModeService for cross-cutting state
  -> template re-renders reactively off signals
```

The pedal connection (Web MIDI/SysEx) and the backend API are two
completely separate concerns that never call each other directly — a
"save this preset" flow reads from `PedalConnection`, then calls
`SongsApi` (future) with the result; they only meet in a page component.

## What NOT to do

- Don't call `navigator.requestMIDIAccess` outside `src/app/midi/`.
- Don't add Angular Material, PrimeNG, or any other component library.
- Don't store the JWT anywhere but `AuthStore` (no ad-hoc
  `localStorage.getItem('token')` scattered around).
- Don't build a feature that assumes Web MIDI works everywhere — always
  check `PedalConnection.isSupported()` first and show an explicit
  unsupported-browser state (Safari/iOS, or any browser on an insecure
  `http://` origin) instead of failing silently. Render
  `UnsupportedBrowserMessage` (`src/app/shared/unsupported-browser-message/`,
  `variant="compact"` for inline spots) instead of writing a new message;
  it is the only place `unsupportedBrowser.*` copy may be referenced.
- Don't add the `three` dependency until a feature actually needs it.
