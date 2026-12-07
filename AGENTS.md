<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

- Z-API: instância por usuário em `zapi_instances` (credenciais cifradas; cliente HTTP só em `server/services/zapi-client.ts`; nunca devolver tokens ao navegador nem colocá-los no n8n).
- HubSpot: só o backend o consulta (src/server/services/hubspot-client.ts, rotas /api/hubspot/*); o navegador usa src/services/hubspot.ts. É só fonte de importação: campanhas leem apenas o banco.
- Disparos: motor em `src/server/dispatch/` (queue.ts = SQL da fila `campaign_messages`; engine.ts = regras de envio; worker.ts + scripts/worker.ts = processo). Destinatários: `groupsData.listRecipients` (únicos por telefone), congelados ao iniciar. Mensagem: `renderTemplate` (src/lib/template.ts, a mesma da prévia). Sem n8n. Nunca registrar telefone, nome ou texto de mensagem em log.
- Shared mock state uses a tiny useSyncExternalStore store in src/services/store.ts; avoids extra deps.
- Backend próprio em src/server/ (data/ = só SQL, services/ = regras, http/ = sessão/guardas, api/ = handlers); rotas finas em src/routes/api/*. Migrations em db/migrations; variáveis em .env.example. Auth: cookie HttpOnly, sem cadastro público; primeiro ADMIN via `npm run admin:create`.
- Auditoria: ações que alteram dados são registradas no despachante da API (src/server/api/router.ts) por uma tabela de regras (src/server/services/audit.ts); novas rotas que alteram dados precisam de uma regra lá. Eventos do worker usam `auditar` no engine. Nunca gravar telefone, nome de contato ou texto de mensagem.
- Tempo real: `/api/eventos` (SSE) em src/server/api/eventos.ts; no navegador, src/services/live.ts. Anexos de template: src/lib/attachment.ts (validação compartilhada), src/server/services/template-attachments.ts, envio em zapi-client.ts (`sendMedia`) e engine.ts.
- Telas que listam dados da loja (`useStore`): use `estadoLista` e os componentes de `components/LoadStates.tsx` (esqueleto, faixa de erro com "Tentar de novo"). A loja marca `loaded: true` também quando a carga FALHA; nunca mostrar "você ainda não criou nada" sem checar `error`.
- Senha: política em `src/lib/password-policy.ts` (compartilhada), regras no servidor em `services/password.ts` e `services/auth.ts`. Senha definida pelo ADMIN é temporária (`must_change_password`): o despachante da API só libera `POST /conta/senha` e `GET /conta/whatsapp` até a troca. Campos do JSON público não podem conter as palavras "senha"/"password" (testes de segurança conferem): use nomes neutros como `trocaObrigatoria`.
- Templates: dono em `criado_por`, visibilidade em `compartilhado` (data/templates.ts `VISIBLE`); só o dono edita (`assertCanEditTemplate`).

