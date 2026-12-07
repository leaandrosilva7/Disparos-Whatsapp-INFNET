# Disparador WhatsApp — configuração e execução

## 1. Supabase (somente como PostgreSQL)
1. Crie um projeto no Supabase. Não use Supabase Auth.
2. Em *Project Settings > Database > Connection string*, copie a string de conexão (pooler).
3. `cp .env.example .env.local` e preencha `DATABASE_URL` (a senha do banco nunca vai para o navegador).

## 2. Instalar, migrar e criar o primeiro ADMIN
```bash
npm ci
npm run db:migrate          # aplica db/migrations (0001 a 0005); seguro repetir
ADMIN_NOME="Seu Nome" ADMIN_EMAIL="voce@empresa.com" ADMIN_SENHA="uma-senha-forte" npm run admin:create
```
O ADMIN é sempre criado no setor **TI**; o comando só funciona uma vez (não existe cadastro público).

## 3. Executar
```bash
npm run dev                 # desenvolvimento
npm run build               # produção (servidor Node em .output/)
npm run start               # sobe o build de produção (PORT=3000 por padrão). Exige HTTPS: o cookie de sessão é Secure
npx vitest run              # testes (usam PGlite em memória; não precisam do Supabase)
```
Depois do login, o ADMIN gerencia setores e operadores em `/usuarios` (ou pela API `/api/admin/*`).

## Instâncias Z-API (uma por usuário)
1. Defina `ZAPI_ENCRYPTION_KEY` no `.env.local` (veja `.env.example`) e rode `npm run db:migrate`.
2. Em `/usuarios`, o ADMIN abre o usuário (ou o botão "Instância Z-API" nas contas administrativas), informa ID da instância, token e Client-Token e clica em **Testar conexão**. O servidor consulta a Z-API de verdade.
3. Alterar qualquer credencial invalida a validação; só campanhas de quem tem instância configurada, validada e conectada podem ser iniciadas/retomadas (o servidor reconsulta a Z-API na hora).

## Regras de acesso (aplicadas no servidor)
- Toda rota `/api/*` exige sessão (cookie HttpOnly); rotas `/api/admin/*` exigem ADMIN.
- ADMIN **vê** campanhas de todos os setores; só **altera** as do próprio setor (TI).
- OPERADOR só acessa dados do próprio setor; IDs de outro setor respondem 404.
- Usuário/setor desativado perde o acesso imediatamente.

## Pendências (dependem de terceiros ou fora do escopo pedido)
- n8n e envio pela Z-API: não implementados (há `TODO(n8n)` em `services/campaigns.ts`). Iniciar campanha só muda o status (após a trava da instância); nada é enviado. Cadastro, teste e status das instâncias já funcionam.
- HubSpot: o navegador consulta o HubSpot só pelo backend (`/api/hubspot/*`, token `HUBSPOT_TOKEN` apenas no servidor). Ao adicionar ao grupo, nome e telefone são salvos no banco; campanhas usam só o que está salvo. Grupos antigos (de antes da migration 0003) podem ter contatos sem dados salvos: reimporte a lista para que entrem como destinatários.
- Gráfico "7 dias" do dashboard segue com dados de exemplo (depende dos envios reais).
- Tela de usuários e setores em `/usuarios` (só ADMIN, item "Usuários" no menu). Não foi testada manualmente no navegador.
- Deploy: o build gera alvo Cloudflare (nitro); `pg` exige `nodejs_compat` ou outro host Node. Não testado contra um Supabase real (sem credenciais aqui); a lógica foi testada em PostgreSQL via PGlite.

## Deploy na VM com Docker

Pré-requisitos na VM: Docker com o plugin Compose, e portas 80/443 liberadas. O projeto fica numa pasta (ex.: `/opt/disparos`).

```bash
cp .env.docker.example .env      # preencha SITE_ADDRESS, ALLOWED_ORIGINS, DATABASE_URL, ZAPI_ENCRYPTION_KEY, HUBSPOT_TOKEN
docker compose up -d --build     # constrói a imagem e sobe app + caddy (HTTPS)
docker compose run --rm app npm run db:migrate            # cria/atualiza as tabelas (rode a cada atualização)
docker compose run --rm -e ADMIN_NOME="Seu Nome" -e ADMIN_EMAIL="voce@empresa.com" -e ADMIN_SENHA="uma-senha-forte" app npm run admin:create   # só na 1ª vez
docker compose ps                # app deve aparecer como "healthy" e worker também como "healthy" (batimento recente em `worker_heartbeat`)
docker compose logs -f app       # acompanhar logs do site/API
docker compose logs -f worker    # acompanhar os disparos (nunca mostra telefone nem texto das mensagens)
```

- Banco na própria VM: `docker compose --profile db up -d` e use `@db:5432` na `DATABASE_URL` (com `DATABASE_SSL=disable`).
- Atualizar o sistema: `git pull`, depois `docker compose up -d --build` e `npm run db:migrate` (via `docker compose run`).
- `/api/saude` responde 200 se o app alcança o banco e 503 se não (usado pelo healthcheck).
- Atrás do Caddy o app enxerga `http://`; por isso `ALLOWED_ORIGINS` precisa ter o endereço público com `https://`.

## Worker de disparos

Sem n8n: o próprio backend envia. `npm run worker` (local) ou o serviço `worker` do compose lê `campaign_messages` e envia pela Z-API.

- **Iniciar** uma campanha congela os destinatários (um por telefone, lidos do banco). **Agendar** só grava a data: o worker começa a campanha na hora.
- Uma mensagem por vez por instância, com intervalo aleatório (padrão 8–20 s) e limite diário (padrão 500). Ajuste com `DISPATCH_*` no `.env`.
- Falha provisória (limite da Z-API, Z-API fora do ar): tenta de novo com espera crescente, até 3 vezes. Tempo esgotado ou worker reiniciado no meio do envio: vira falha e **não** reenvia sozinho (evita mensagem em dobro); use "Reenviar falhas" depois de conferir.
- Pausa automática, com motivo na tela: instância desconectada/recusada, ou 5 falhas seguidas.
- Rode **uma** réplica do worker. Testes: `npx vitest run src/server/dispatch` (Z-API simulada, nada é enviado de verdade).

## Testes

- `npx vitest run`: usa um Postgres em memória (PGlite). Não precisa de nada instalado, e a Z-API é simulada (nenhuma mensagem real é enviada).
- Contra um Postgres de verdade (útil para validar a versão/driver do banco que a empresa fornecer):
  `TEST_DATABASE_URL=postgresql://usuario:senha@localhost:5432/meubanco_test npx vitest run --no-file-parallelism`.
  **Os testes apagam as tabelas** do banco indicado; por isso o nome do banco precisa conter `test`.

## Webhook da Z-API (entregue, lido e resposta)

Sem webhook o sistema só sabe que a Z-API **aceitou** a mensagem. Com ele, passa a registrar entregue, lida e se o contato respondeu.

1. Gere um segredo: `openssl rand -hex 24` e coloque em `ZAPI_WEBHOOK_SECRET` no `.env` da VM. Reinicie o app (`docker compose up -d`).
2. No painel da Z-API, em cada instância, cadastre o endereço `https://SEU-SITE/api/webhooks/zapi/<segredo>` nos campos **"Ao receber"** e **"Receber status da mensagem"** (o mesmo endereço nos dois).
3. O site precisa estar acessível pela internet (a Z-API é quem chama). Segredo errado ou webhook desligado respondem 404.
4. Como funciona: o aviso de status traz o id da mensagem (guardado no envio) e marca entregue/lida; o aviso de mensagem recebida marca a resposta na mensagem **mais recente** enviada àquele telefone, pela mesma instância, nos últimos 7 dias. Só a primeira entrega, leitura e resposta contam; avisos repetidos não mudam nada.
5. Limite conhecido: se o aviso chegar antes de o envio ter sido gravado (raro, o envio grava em milissegundos), ele é ignorado.

## Janela de horário de envio

Para o worker só enviar em horário comercial, preencha no `.env` (fuso de Brasília): `DISPATCH_WINDOW_START=08:00`, `DISPATCH_WINDOW_END=18:00` e, se quiser, `DISPATCH_WINDOW_DAYS=1,2,3,4,5` (1 = segunda ... 7 = domingo). Vazio = sem restrição. Fora da janela as campanhas continuam **Em andamento** esperando abrir (o painel da campanha mostra quando retoma). Uma campanha agendada que atrasou começa quando o worker voltar, mas só envia dentro da janela. Reinicie o worker depois de mudar.

## Anexos nos templates

Cada template pode ter **um** anexo: imagem (JPG, PNG, WebP; até 5 MB), documento (PDF, Word, Excel, PowerPoint, TXT, CSV; até 10 MB) ou áudio (MP3, OGG, M4A; até 5 MB). O arquivo fica no banco (entra no backup) e vai à Z-API em base64 junto com cada mensagem, então o servidor **não** precisa estar acessível pela Z-API para enviar.

- Imagem e documento: uma mensagem só, com o texto do template como legenda.
- Áudio: o WhatsApp não aceita legenda, então o texto sai primeiro e o áudio logo depois. Se o áudio falhar depois do texto, a nova tentativa **não repete o texto**.
- O arquivo é lido na hora de cada envio: trocar ou remover o anexo com a campanha rodando vale para as mensagens seguintes.
- O servidor recusa extensão fora da lista, tipo que não combina e arquivo cujo conteúdo não bate com a extensão (ex.: um PNG com nome de PDF).
- Um anexo grande repete o mesmo arquivo em cada mensagem: prefira arquivos pequenos (uma imagem de 200 KB sai bem mais rápido que uma de 5 MB).

## Auditoria e saúde do sistema (somente ADMIN)

Menu **Auditoria**. Aba *Atividade*: quem fez o quê (criar/editar/iniciar/pausar campanhas, grupos, templates, usuários, instâncias Z-API, entradas no sistema) e os eventos do worker (campanha concluída, pausa automática, janela abrindo e fechando...), com filtros por período, ação, origem e usuário. Aba *Sistema*: se o worker está batendo, a fila de envio, o ritmo configurado e o webhook. A auditoria **nunca** guarda telefone, nome de contato nem texto de mensagem. O worker apaga registros com mais de 365 dias (`AUDIT_RETENTION_DAYS` muda isso, mínimo 30).

## Atualização em tempo real

O painel recebe avisos do servidor (Server-Sent Events, rota `/api/eventos`) quando uma campanha muda e recarrega sozinho; se a conexão falhar, volta a consultar a cada 5 s. Cada usuário pode ter até 5 abas com tempo real. No Caddy a rota não é comprimida nem retida (já configurado no `Caddyfile`); se usar outro proxy, desligue o buffer/compressão para `/api/eventos`.

## Como testar "entregue" e "lido"

1. **Simulado (rápido, sem depender da Z-API):** depois de ter uma mensagem **enviada** no banco (campanha de teste para o seu próprio número), rode `npm run webhook:simular -- READ` (ou `RECEIVED`). Ele escolhe a última mensagem enviada ainda não lida, manda o aviso ao app e mostra a resposta (`HTTP 200 {"ok":true}`). `APP_URL` muda o endereço do app (padrão `http://localhost:3000`). Atenção: grava "lida" de mentira no banco do `.env.local`; use só em teste.
2. **Real:** cadastre o endereço do webhook no painel da Z-API (ver seção do webhook), envie para o seu número e **abra a conversa** no celular. A Z-API só avisa "lida" se as **confirmações de leitura** estiverem ligadas no WhatsApp (de quem envia e de quem recebe). A Z-API não alcança `localhost`: para testar real fora da VM, use um túnel (ngrok ou cloudflared).
3. **Onde conferir:** painel da campanha (contadores Entregues e Lidas, e "Entregue · Lida" em cada contato), Auditoria > Sistema ("Último aviso recebido"), log do app (`[webhook] leitura: 1 mensagem(ns)`).

## Se o webhook não funcionar (diagnóstico)

Abra **Auditoria > Sistema > Webhook da Z-API**: o cartão mostra se o webhook está *Configurado*, *Desligado* ou com *Segredo inválido*, quantos avisos chegaram desde que o app iniciou, o último (tipo e status), quantos foram ignorados e quantas chamadas vieram com segredo errado, com uma dica do que fazer em cada caso. O log do app (`[webhook] ...`) diz o mesmo.

Causas mais comuns: endereço sem o caminho completo (precisa ser `https://SEU-SITE/api/webhooks/zapi/<segredo>`); segredo fora das regras (24+ caracteres só com letras, números, `_` e `-`: use `openssl rand -hex 24`, **não** base64); app não reiniciado depois de definir o segredo; webhook cadastrado só em "Ao receber" (o "lido" vem em **"Receber status da mensagem"**); confirmações de leitura desligadas no WhatsApp; usar `npm run dev` com túnel (o Vite bloqueia o endereço do túnel: use `npm run build` e `npm run start`). **O segredo do endereço é o `ZAPI_WEBHOOK_SECRET`, nunca a `ZAPI_ENCRYPTION_KEY`** (essa cifra as credenciais e jamais deve aparecer em URL).

## Senhas e recuperação de acesso

- **Minha conta** (menu lateral): cada pessoa troca a própria senha informando a atual. A senha precisa ter de 10 a 72 caracteres. Errar a senha atual conta nas mesmas tentativas do login (5 erros bloqueiam por 15 minutos). Ao trocar, as **outras** sessões da pessoa são encerradas.
- **Senha definida pelo ADMIN é temporária**: ao criar o usuário, ao editar com "nova senha" ou ao gerar uma senha temporária. No primeiro acesso a pessoa é levada direto a *Minha conta* e **o servidor bloqueia todo o resto** até ela definir uma senha própria. Quem já existia antes desta versão não é afetado.
- **Esqueci a senha (sem e-mail):** o ADMIN abre *Usuários*, clica em **Senha** na linha da pessoa e gera uma senha temporária. Ela aparece **uma única vez** (não fica guardada em claro nem na auditoria), as sessões abertas da pessoa são encerradas e um bloqueio por tentativas errado é liberado. O ADMIN repassa a senha por um canal seguro.
- Recuperação por e-mail ("link para redefinir") exigiria um servidor de e-mail (SMTP); fica como melhoria futura.

## Templates: exclusivos de quem os cria

Cada template pertence a quem o criou. Por padrão **só o dono vê e usa**; ao criar ou editar, o dono pode ligar **Compartilhar com o meu setor** (todos do setor passam a usar nas campanhas, mas só o dono edita ou exclui). Templates que já existiam antes desta versão continuam compartilhados com o setor. Não dá para voltar um template compartilhado a exclusivo enquanto uma campanha **em aberto de outra pessoa** o usa. O nome é único por dono. Outro setor nunca vê templates, compartilhados ou não.
