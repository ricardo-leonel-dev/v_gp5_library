# Code Conventions

> Extreme homogeneity. Agents predict better when the codebase looks like
> itself throughout.

## Language/Style

- **Language & version:** TypeScript + Angular 22, standalone components
  only, signals for state. Package manager is Bun (`bunx @angular/cli` for
  `ng generate`, `bun add` for new dependencies).
- **Human-facing language:** all code — routes, selectors, file/variable/
  function names, comments — is in **English** (e.g. `songs`, `login`,
  `SongsPage`). Every piece of UI text the user actually reads goes through
  Transloco (`*transloco="let t"` + `t('namespace.key')`) with both an
  `es` and `en` entry in `public/i18n/*.json` — never a hardcoded string in
  a template, regardless of which language it's written in. `es` is the
  default language. Exception: a language switcher's own option labels
  (e.g. "ES"/"EN") stay as language autonyms, not translated content.
- **Formatter/linter:** Prettier (scaffolded by `ng new`) — no explicit
  run command configured yet beyond editor integration.
- **Line length / formatting rules:** Prettier defaults.

## Names

| Construct              | Convention                       | Example                     |
| ----------------------- | --------------------------------- | ----------------------------- |
| Component class         | PascalCase, no `Component` suffix | `SongsPage`, `DarkModeToggle` |
| Component file/selector | kebab-case, `app-` prefix on selector | `songs-page.ts` / `app-songs-page` |
| Services                | PascalCase, descriptive noun      | `AuthStore`, `AuthApi`        |
| Signals                 | camelCase, no `$` suffix (that's an RxJS convention, not used here) | `isAuthenticated`, `submitting` |
| Files                   | kebab-case                        | `auth-store.service.ts`       |

## File Structure

One component per folder (`<name>/<name>.ts` + `<name>.html`), no inline
templates except for genuinely trivial components. No NgModules — every
component is `standalone` (implicit default in Angular 22) with its own
`imports` array.

## Tests

- **Test file location/naming:** colocated, `<name>.spec.ts` (matches
  `ng generate`'s own convention, e.g. `app.spec.ts`).
- **Test framework:** Vitest via `@angular/build:unit-test` (`bun run
  test` / `ng test`) — not Karma/Jasmine.
- **Fixture/isolation convention:** pure logic (e.g.
  `resolveInitialDarkMode`, `WebMidiPedalConnection.isSupported`) gets a
  plain Vitest test with no Angular TestBed. Anything touching Angular DI
  (components, services using `inject()`) uses `TestBed.configureTestingModule`
  — reuse `appConfig.providers` rather than hand-listing providers, unless
  a test specifically needs to override one (e.g. mocking `HttpClient`
  with `provideHttpClientTesting()`). Browser globals the code depends on
  (`navigator`, `matchMedia`) are stubbed with `vi.stubGlobal`, never left
  to whatever jsdom happens to provide.

## Error Handling

Signal-based `error` state on page components (see `LoginPage`/
`RegisterPage`), translated via Transloco keys (`auth.login_error`, etc.)
rather than hardcoded strings — every user-facing error message must have
an `es`/`en` entry in `public/i18n/*.json`.

## Comments

By default, comments are **not** written. They are only allowed when they
explain a non-obvious *why* (e.g. the browser-support comment on
`WebMidiPedalConnection`). Well-named identifiers should do the rest.
