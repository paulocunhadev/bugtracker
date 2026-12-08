# BugTrack — monólito React + SQLite para rastrear bugs dos seus projetos

Backend **Express + node:sqlite** (SQLite nativo do Node) e frontend **React (Vite)**. Login com senha via hash **bcrypt**, sessão com **JWT**. Layout claro e limpo, tema escuro opcional não incluído (simplicidade). Não há nenhum estado global — só `useState`/`fetch`, sem React Router (o app tem 2 estados: login e projeto selecionado).

## Estrutura

```
.                              # raiz do monolito
├── .gitignore
├── server/                    # API + SQLite (better-sqlite3)
│   ├── package.json
│   └── src/
│       ├── index.js           # Express: auth, projetos e bugs; serve dist em prod
│       ├── db.js              # node:sqlite - schema das tabelas
│       └── seed.js            # cria o usuário inicial
└── client/                    # React (Vite)
    ├── package.json
    ├── vite.config.js         # proxy /api -> localhost:3000 no dev
    ├── index.html
    └── src/
        ├── main.jsx
        ├── App.jsx            # login, sidebar, lista de bugs e modais
        ├── api.js             # fetch com token JWT
        └── styles.css         # tema claro, cinza + azul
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
| POST | `/api/projects/:id/bugs` | criar bug |
| PATCH/DELETE | `/api/bugs/:id` | editar / excluir |

## Funcionalidades do client

- Tela de login com abas *Entrar* / *Criar conta*; token JWT em `localStorage`.
- Sidebar com projetos (cor + contagem de bugs), criar projeto, sair.
- Lista de bugs com busca por título/descrição, filtro de status e severidade.
- Modais para criar/editar bug e para novo projeto.

## Licença

Este projeto é distribuído sob a **GNU General Public License v3.0** — veja o arquivo [LICENSE](LICENSE).
