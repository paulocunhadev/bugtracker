[![CI](https://github.com/paulocunhadev/bugtracker/actions/workflows/ci.yml/badge.svg)](https://github.com/paulocunhadev/bugtracker/actions/workflows/ci.yml)

# BugTrack — monólito React + SQLite para rastrear bugs dos seus projetos

Backend **Express + node:sqlite** (SQLite nativo do Node) e frontend **React (Vite)**. Login com senha via hash **bcrypt**, sessão com **JWT**. Tema claro e escuro com alternância persistente. Não há nenhum estado global — só `useState`/`fetch`, sem React Router (o app tem 2 estados: login e projeto selecionado).

## Estrutura

```
.                              # raiz do monolito
├── .gitignore
├── .github/workflows/ci.yml   # CI: testes da API + build do cliente a cada push
├── Dockerfile                 # imagem multi-stage (build do client + só runtime)
├── docker-compose.yml         # deploy com um comando, com volumes persistentes
├── server/                    # API + SQLite (node:sqlite)
│   ├── package.json
│   ├── test/smoke.mjs         # suíte de fumaça da API (npm test)
│   └── src/
│       ├── index.js           # Express: auth, projetos e bugs; serve dist em prod
│       ├── db.js              # schema das tabelas + migrações idempotentes
│       └── seed.js            # cria o usuário inicial
└── client/                    # React (Vite)
    ├── package.json
    ├── vite.config.js         # proxy /api -> localhost:3000 no dev
    ├── index.html
    └── src/
        ├── main.jsx
        ├── App.jsx            # login, sidebar, painel geral, board e modais
        ├── api.js             # fetch com token JWT
        └── styles.css         # design tokens BRUTAL LEDGER (papel/carvão), fontes Space Grotesk/IBM Plex
```

## Iniciar tudo com um clique

- `start.bat` — instala as dependências (na primeira vez), **pergunta e-mail e senha para criar o usuário inicial** (só quando o banco ainda não existe), e abre duas janelas: API na porta 3000 e cliente na porta 5173.
- `stop.bat` — fecha os processos nas portas 3000 e 5173.

> Evite usar `%`, `&` ou `!` no e-mail/senha digitado pelo `start.bat` (caracteres especiais do batch).

## Rodar em desenvolvimento

Requer **Node 22 ou superior** (usa o SQLite nativo do Node via `node:sqlite` — nada de compilacao nativa, ideal para Windows sem Visual Studio Build Tools).

As dependencias sao todas JavaScript puro (`bcryptjs`, `cors`, `express`, `jsonwebtoken`) — o `npm install` nunca falha por falta de compilador.

```bash
cd server && npm install
node src/seed.js seu@email.com sua_senha   # cria o usuário inicial
npm run dev                               # API em http://localhost:3000

# em outro terminal:
cd ../client && npm install
npm run dev                                # client em http://localhost:5173
```

O Vite proxia `/api/*` para a porta 3000, então não há CORS no dev.

## Produção (monólito de verdade)

```bash
cd client && npm run build                 # gera client/dist
cd ../server && node src/index.js          # API + serve o frontend na :3000
```

O `index.js` detecta se `client/dist` existe e passa a servir o app React junto com a API — um único processo para tudo. Use `JWT_SECRET` como variável de ambiente.

## Segurança

- Senha: `bcrypt.hashSync(senha, 12)` no cadastro; `bcrypt.compareSync` no login (tempo constante).
- Hash nunca sai da API nem chega ao client (`delete user.password_hash`).
- Todas as rotas de projetos/bugs filtram por `user_id`, então um usuário nunca vê dados de outro.

## API

| Método | Rota | Função |
|---|---|---|
| POST | `/api/auth/register` | criar conta (retorna token) |
| POST | `/api/auth/login` | entrar (retorna token) |
| GET | `/api/auth/me` | validar sessão |
| GET/POST/PATCH/DELETE | `/api/projects` | CRUD de projetos |
| GET | `/api/projects/:id/bugs` | lista com filtros `status`, `severity`, `q` |
| POST | `/api/projects/:id/bugs` | criar bug (com `assignee` opcional) |
| GET/POST | `/api/projects/:id/sprints` | listar / criar sprints do projeto |
| PATCH | `/api/sprints/:id` | renomear, datas, ativar/fechar (409 se já existir ativo) |
| DELETE | `/api/sprints/:id` | excluir sprint (bugs voltam para o backlog) |
| GET | `/api/projects/:id/bugs?sprint=` | filtrar por sprint (`backlog` ou id numérico) |
| GET | `/api/sprints/:id/burndown` | `{total, ideal[], actual[]}` — curva ideal vs. real |
| PATCH/DELETE | `/api/bugs/:id` | editar / excluir (registra no histórico) |
| GET/POST | `/api/bugs/:id/comments` | comentar / listar comentários |
| GET | `/api/bugs/:id/history` | histórico de alterações (quem, o que, quando) |
| GET | `/api/bugs/:id/files` | lista capturas de tela do bug |
| POST | `/api/bugs/:id/screenshots` | upload multipart (campo `image`, até 5MB) |
| DELETE | `/api/files/:id` | excluir uma captura |
| GET | `/api/health` | healthcheck (Docker/CI) |

## Funcionalidades do client

- Tela de login com abas *Entrar* / *Criar conta*; token JWT em `localStorage`.
- Sidebar com projetos (cor + contagem de bugs), criar projeto, sair.
- Kanban com 4 colunas (Aberto → Em andamento → Resolvido → Fechado) e **arrastar-e-soltar** entre statuses.
- Campos do bug: severidade, status e **responsável** (opcional); o responsável aparece no card.
- Comentários e **histórico automático** de alterações dentro do modal de edição.
- Upload de **capturas de tela** no modal do bug; imagens só são servidas com token JWT.
- Botões **CSV / JSON** para exportar a lista atual (respeitando os filtros ativos).
- **Tema claro/escuro**: alternância persistente com botão de micro-label mono (`CLARO`/`ESCURO`) no sidebar; preferência salva em `localStorage`; design tokens BRUTAL LEDGER.
- **Responsivo**: drawer de projetos ≤768px com hamburger flutuante e scrim ao abrir; **Painel geral** redesenhado (health bar, distribuição por status/severidade).
- **Labels/tags**: etiquetas por bug (chips no formulário, Enter adiciona); filtros de label e responsável na toolbar; coluna "Labels" na exportação CSV/JSON; mudanças de labels entram no histórico do bug.
- Modais para criar/editar bug e para novo projeto.

## Sprints e burndown

- **Sprints por projeto**: crie, ative, feche e exclua sprints no modal "Gestão de sprints" (faixa acima do board). Um sprint **ativo** por projeto por vez — ativação só a partir de `planejado`, e excluir devolve os bugs ao backlog.
- **Backlog = sem sprint**: atribuir um bug a um sprint tira ele do backlog; ejetar volta. Abas **BOARD | BACKLOG | SPRINT** no board quando o projeto tem sprints; a aba SPRINT mostra só os bugs do sprint ativo.
- **Pontos de história**: estimativa opcional (0–999) no formulário do bug, com chip `PT` nos cards pontuados e coluna na exportação CSV/JSON.
- **Burndown retroativo**: ideal (linha reta dos pontos totais até 0 no prazo) vs. real (desce conforme bugs fecham, contados pela transição de status no histórico), desenhado em SVG inline no modal de gestão. Limitação assumida do design: usa o valor *atual* de `points` — se a estimativa mudou depois, o burndown reflete o valor novo. Design completo em `docs/superpowers/specs/2026-12-09-scrum-design.md`.

## Board estilo Trello

- **Quick-add**: botão “+ Adicionar um cartão” no pé de cada coluna cria o bug direto na coluna clicada (com o status dela); na aba SPRINT o cartão nasce já anexado ao sprint ativo.
- **Barra de severidade**: cada card tem uma faixa colorida no topo indicando a severidade (baixa → crítica), substituindo o chip de texto anterior.
- **Badge de checklist**: todo card mostra `▣ feitos/total` — clicar abre o checklist inline no próprio card.
- **Checklist inline**: itens com checkbox de conclusão, remoção sem confirmação e campo de novo item (Enter adiciona); a badge e o contador do board atualizam na hora.
- **Limitação assumida**: arrastar cards por toque (mobile) não funciona — o board usa HTML5 drag-and-drop, que não dispara em touch (ruling 11).

## Testes

A suíte de fumaça sobe um servidor isolado (banco temporário + porta aleatória) e exercita login, projetos, bugs com responsável, kanban, histórico, comentários, uploads e isolamento entre usuários:

```bash
cd server && npm test    # 50 verificações; sai com código 1 se alguma falhar
```

O mesmo roda no **CI do GitHub Actions** a cada push (`npm test` na API + `npm run build` no cliente).

## Publicar com Docker

```bash
docker compose up -d --build    # sobe a API + frontend na porta 3000
```

O `docker-compose.yml` já monta `server/data` (banco) e `server/uploads` (capturas) como volumes — os dados sobrevivem a redeploys. Variáveis úteis:

| Env | Função |
|---|---|
| `JWT_SECRET` | **obrigatório em produção** (troque o padrão!) |
| `SEED_EMAIL` / `SEED_PASSWORD` / `SEED_NAME` | cria o usuário inicial se o banco estiver vazio |

Só com Docker CLI, sem compose:

```bash
docker build -t bugtracker .
docker run --rm -p 3000:3000 -v $PWD/data:/app/server/data -e JWT_SECRET=... bugtracker
```

Para VPS/nuvem (Render, Railway, Coolify): a imagem final é `node:22-alpine`, escuta na porta **3000** e serve API + SPA no mesmo processo — só mapeie a porta da plataforma para 3000.

## Serviço fixo + backup automático

### A) Rodar como serviço (máquina local ou VPS)

```bash
docker compose up -d --build   # API+SPA na porta 3000, reinicia sozinho
docker compose logs -f app     # acompanhamento
docker compose down            # parar
```

O compose já traz `restart: unless-stopped`, `logging` limitado (10 MB × 3 arquivos) e o `HEALTHCHECK` da imagem; banco e anexos ficam persistidos em bind mounts (`server/data/`, `server/uploads/`).

> Antes de publicar na VPS com seu domínio: troque `JWT_SECRET` e coloque um reverse proxy (Caddy/Nginx) apontando para `127.0.0.1:3000`. Quando quiser, eu preparo o Caddyfile/nginx.conf.

### C) Backup automático

```bash
./scripts/backup.sh    # snapshot VACUUM INTO → server/backups/app-AAAAMMDD-HHMMSS.db.gz
```

Funciona com o app rodando em compose **ou** localmente (o script detecta). Mantém os 30 snapshots mais recentes — mude com `BACKUP_RETENTION=N`. O snapshot é tirado pelo próprio runtime do app (`node:sqlite`), então funciona mesmo com o banco aberto.

Cron diário às 3h (na VPS, `crontab -e`):

```cron
0 3 * * * cd /caminho/para/Bug-Tracker && ./scripts/backup.sh >> server/backups/backup.log 2>&1
```

## Licença

Este projeto é distribuído sob a **GNU General Public License v3.0** — veja o arquivo [LICENSE](LICENSE).


## Funções extras (fase 2)

### Papéis (admin / editor / viewer)
- Todo usuário novo começa como **editor**; o primeiro acesso autenticado com token promove a **admin** automaticamente.
- Trocar papel: `PATCH /api/users/me/role` corpo `{"role":"editor"|"viewer"|"admin"}`. Visitantes só leem (escritas devolvem 403).

### Webhook de entrada — CI abre o bug sozinho
No servidor, defina `WEBHOOK_TOKEN=<seu-segredo>` e chame:
`POST /api/webhooks/ci` com header `x-bugtrack-token` e corpo
`{"project":"nome ou id do projeto","title":"...","description":"...","severity":"high","url":"link do run"}`.
Template pronto para copiar: `.github/workflows/report-bug.yml`.

### Notificações de saída
Defina `WEBHOOK_URL` no servidor — eventos (bug criado por CI, importações, relações, mudanças de papel) são enviados via POST para essa URL.

### Campos e recursos novos em bugs
- `due_date`, `environment_os`, `environment_browser`, `environment_version`
- Busca global: `GET /api/search?q=` (título, descrição, ambiente e comentários)
- Views salvas: `GET/POST/DELETE /api/projects/:id/views`
- Importador: `POST /api/projects/:id/import` corpo `{"items":[...]}` (máx. 500 por vez)
- Relações: `POST /api/bugs/:id/relations` com `kind` em `parent`, `blocked`, `duplicate`

