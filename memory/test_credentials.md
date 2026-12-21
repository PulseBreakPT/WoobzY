# Contas de teste

Nenhuma conta de teste estava documentada antes da correção dos módulos em falta de 2026-12-20.

Autenticação existente: Clerk gerido; configuração em `/api/clerk/config`.
Para criar ou reutilizar contas dedicadas de preview, seguir `/app/auth_testing.md`. Registar aqui imediatamente o email, palavra-passe de teste, ID e função de cada conta criada; nunca guardar chaves Clerk, tokens ou tickets.
- Dedicated preview admin: email `test_cais_20261220_admin+clerk_test@example.com`, password `TEST_Cais-preview-2026!`, Clerk ID `user_3Nl9ZuzNM5yLm7Jll7UmLAPEJ3L`. Role: admin; browser session: fresh ticket per call.

- Dedicated preview member: email `test_cais_20261220_member+clerk_test@example.com`, password `TEST_Cais-preview-2026!`, Clerk ID `user_3Nl9Zwz6kDahYefbWEAJ5jFPQQZ`. Role: member; browser session: fresh ticket per call.

- Dedicated preview other: email `test_cais_20261220_other+clerk_test@example.com`, password `TEST_Cais-preview-2026!`, Clerk ID `user_3Nl9ZwOR7P30DvtaM6JStBXEEmJ`. Role: other tenant admin; browser session: fresh ticket per call.

## Verified test setup (2026-12-21)
- Admin and member belong to `TEST_Cais Startup Repair`; member invitation accepted through the real API.
- Other account owns `TEST_Cais Other Tenant`, created through onboarding with demo disabled.
- Real browser ticket sign-in verified for admin and member. No saved browser session support: issue fresh tickets for each browser call, then navigate from `/sign-in` to `/` after activation.
- Test order/catalog records were removed by exact IDs after testing. These dedicated users and workspaces are retained; passwords/roles were not changed.
