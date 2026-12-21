# Testing: Emergent-managed Clerk

This project already uses managed Clerk (`backend/clerk_auth.py`, runtime `/api/clerk/config`, React `ClerkAuthProvider`). Do not replace or bypass auth. Read the auth skill `references/clerk/testing.md` for the full supported test recipe.

## Preview test credentials and sessions
- Check `/app/memory/test_credentials.md` first. There were no documented test users before this repair.
- Use the development instance only. Never print the secret key, tokens or sign-in tickets.
- Get `CLERK_SECRET_KEY` from process environment; the skill permits a fallback inside the test script from `/app/backend/.env` when missing in the shell. Never view/cat that file or log its contents.
- Clerk backend API: `https://api.clerk.com/v1`. Send `Authorization: Bearer <key>`, `Content-Type: application/json`, and `User-Agent: emergent-test` on all requests.
- POST `/users` with a fictional `+clerk_test@example.com` email, `password` and `skip_password_checks: true`, or reuse an existing dedicated test user. Record email/password/user ID and role in `/app/memory/test_credentials.md` immediately. Never use real user accounts.
- POST `/sessions` with `user_id`; POST `/sessions/{id}/tokens` with `expires_in_seconds: 600` returns `jwt`. Keep tokens out of tool/chat output.
- Call real backend routes at the external URL from frontend `REACT_APP_BACKEND_URL`, with `Authorization: Bearer <jwt>`.
- The user creates a test workspace via the real `/api/onboarding` endpoint. No role/tenant shortcuts are needed for the owner. For a collaborator, create a second test user and invite them via `/api/team/invites`, then accept using their own token. Keep test data in dedicated test workspaces.

## Browser
Headless password/sign-up flows can be blocked by Clerk bot protection. This is expected; do not rewrite auth, set cookies manually, use `setSession`, or handshake URLs. Use development sign-in tickets:
1. POST `/sign_in_tokens` with `user_id` and `expires_in_seconds: 600`.
2. Save the ticket to a file such as `/tmp/clerk_ticket_admin`, without printing it.
3. Navigate to the current external preview URL `/sign-in`, wait for `window.Clerk?.loaded`.
4. Read and remove the ticket file in the browser automation runner; pass its contents to `page.evaluate` as an argument, never embed the ticket in source or URL.
5. In the page, `const si = await window.Clerk.client.signIn.create({strategy: 'ticket', ticket}); await window.Clerk.setActive({session: si.createdSessionId});`.
6. Verify the actual workspace UI appears and sign-out returns to the signed-out screen. New browser sessions require new single-use tickets.

## Repair regression checks
- `yarn build` succeeds with no unresolved imports. No `vite-error-overlay`, module failures or uncaught page exceptions.
- New-user setup, dashboard, orders, customers, suppliers, products, team and settings mount without errors.
- Create/edit an order, add a note, filter/list/detail, create/edit catalog records, create a team, save settings and notification preferences; verify persisted responses and reload.
- Member can read workspace-wide orders; backend `can_edit` controls edit visibility. Check 403 on disallowed edit, 404 on foreign-tenant order, 401 without token. Do not change authorization behavior as part of this repair.
- Check 320/768/1024/1440 widths for overflow and navigation. Auth bot protection is not an import failure.
- Document any untested existing integrations separately; do not report the whole SaaS complete based on this repair.