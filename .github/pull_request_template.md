## Summary

<!-- Describe what this PR changes and why. -->

## Related Issue

<!-- Closes #123 -->

## Type of Change

- [ ] Bug fix
- [ ] New feature
- [ ] Security hardening
- [ ] Refactor / performance
- [ ] Documentation / templates
- [ ] Tests

## Verification

- [ ] `pnpm typecheck` passes
- [ ] `pnpm test` passes (offline fixture tests, no live API calls)
- [ ] `pnpm build` passes
- [ ] `pnpm e2e` passes (for UI or user-flow changes)
- [ ] `pnpm desktop:check` passes (for changes under `apps/desktop`, requires Rust)

## Security & Privacy Checklist

- [ ] No secrets, tokens, `.env`, or personal `config/follow.json` files are included
- [ ] If modifying `apps/web/server/local-bridge.ts`, localhost-only, SSRF/DNS, redirect, response-size, and credential-origin boundaries remain enforced with tests
