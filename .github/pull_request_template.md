## Summary

<!-- What changed, and why? Note any breaking change or migration of stored data, or write "none". -->

**Breaking changes or data migration:**

## Related Issue

<!-- For example: Closes #123. Discuss large features in an issue first. -->

## Test Plan

<!-- List the commands you ran, their results, and any manual checks. -->

- [ ] `pnpm typecheck`, `pnpm test`, `pnpm eval` and `pnpm build` pass
- [ ] UI or flow changes: `pnpm e2e` passes
- [ ] Changes under `apps/desktop`: `pnpm desktop:check` passes
- [ ] Dependency changes: `pnpm audit --prod` reports no vulnerabilities

## Checklist

<!-- Tick what you checked. Delete any group that does not apply. -->

**Every pull request**

- [ ] It has one clear goal, and I have reviewed, understood and tested every line
- [ ] No tokens, API keys, `.env`, `config/follow.json` or personal data in the diff, logs or screenshots
- [ ] Documentation is updated if behavior, commands or security rules changed

**UI, accessibility and translations**

- [ ] Screenshots attached: light, dark and 390px wide
- [ ] WCAG AA contrast, keyboard access, and accessible names that contain the visible label
- [ ] No sideways scrolling at 390px, and no `dangerouslySetInnerHTML`
- [ ] New or changed text is in all five languages (`zh-TW`, `zh-CN`, `en`, `ja`, `ko`)
- [ ] The main bundle chunk did not grow, or the reason is explained above

**Network, credentials and stored data**

- [ ] Requests stay inside the existing SSRF, DNS pinning, redirect and GraphQL allowlist rules
- [ ] The local bridge and the desktop proxy enforce the same rules, with tests for both
- [ ] No credential is written to app state, caches, backups, the sync Gist or exports
