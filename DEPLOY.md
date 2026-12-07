# Implantação na VM INFNET039 (Debian 13) — passo a passo

Endereços:
- Aplicação (só rede interna): `https://infnet039.int.infnet.com.br`
- Webhook da Z-API (público): `https://webhook-disparos-whatsapp.infnet.edu.br/api/webhooks/zapi/<segredo>`

## Pré-requisitos
- Docker com o plugin Compose.
- Portas 80 e 443 liberadas. O endereço do webhook precisa chegar à internet; o da aplicação só à rede interna.
- Certificado HTTPS da aplicação (`cert.pem` e `key.pem`) em `./certs`. O webhook usa Let's Encrypt automático
  (se 80/443 estiverem abertas na internet) ou um certificado de CA pública em `./certs/webhook-*.pem`.
- Um PostgreSQL acessível (da empresa ou o do compose com `--profile db`).

## 1. Configurar o `.env`
```bash
cd /opt/disparos
cp .env.docker.example .env
chmod 600 .env
```
Preencha: `DATABASE_URL`, `DATABASE_SSL`, `ZAPI_ENCRYPTION_KEY` (`openssl rand -base64 32`), `HUBSPOT_TOKEN`,
`ZAPI_WEBHOOK_SECRET` (`openssl rand -hex 24`). Confira `SITE_ADDRESS`, `ALLOWED_ORIGINS`, `CADDY_TLS`,
`WEBHOOK_ADDRESS` e `WEBHOOK_TLS`. **Guarde cópia de `ZAPI_ENCRYPTION_KEY`**: sem ela as credenciais da Z-API cadastradas não podem ser lidas.

Banco local (opcional): defina também `POSTGRES_PASSWORD`, use `@db:5432` na `DATABASE_URL`, `DATABASE_SSL=disable`
e `COMPOSE_PROFILES=db`.

## 2. Subir
```bash
docker compose up -d --build
docker compose run --rm app npm run db:migrate        # cria/atualiza as tabelas (repetir a cada atualização)
docker compose run --rm -e ADMIN_NOME="Nome" -e ADMIN_EMAIL="email@infnet.edu.br" -e ADMIN_SENHA="senha-forte" app npm run admin:create   # só na 1ª vez
```

## 3. Conferir
```bash
docker compose ps                  # app e worker "healthy"; caddy "running"
docker compose logs --tail=50 worker
curl -sk https://infnet039.int.infnet.com.br/api/saude          # {"ok":true}
curl -s -o /dev/null -w "%{http_code}\n" https://webhook-disparos-whatsapp.infnet.edu.br/api/saude   # 404 (só o webhook é público)
curl -s -o /dev/null -w "%{http_code}\n" -X POST https://webhook-disparos-whatsapp.infnet.edu.br/api/webhooks/zapi/segredo-errado   # 404
```

## 4. Cadastrar o webhook na Z-API
Em cada instância, nos campos **"Ao receber"** e **"Receber status da mensagem"**, o mesmo endereço:
`https://webhook-disparos-whatsapp.infnet.edu.br/api/webhooks/zapi/<ZAPI_WEBHOOK_SECRET>`

## Operação
- Worker: **sempre 1 réplica** (o intervalo entre mensagens é controlado em memória). Sem porta.
- Healthcheck do worker: batimento recente (até 90 s) em `worker_heartbeat` (`scripts/worker-healthcheck.ts`).
- Atualizar: copiar a nova versão, `docker compose up -d --build` e rodar `db:migrate`.
- Backup: o PostgreSQL é o único estado do sistema (inclui anexos de templates) e o volume `caddy_data` guarda os certificados emitidos.
- Logs: nunca contêm telefone nem texto de mensagem.

## Na VM do Daniel (proxy já existente nas portas 80/443)
O Caddy do projeto fica desligado (profile `standalone`). Quem atende 80/443 é o proxy do Daniel (`infnet039-campanhas-proxy-1`), que
precisa encaminhar para `http://disparos-app:3000` (o app entra na rede dele via `PROXY_NETWORK`, com esse apelido).
Passo a passo completo e blocos de configuração do proxy: ver `VM-DANIEL.md`.
