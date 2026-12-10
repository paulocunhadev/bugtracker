// Suíte de fumaça da API — rode com `npm test` (dentro de server/).
// Sobe um servidor isolado (banco temporário + porta aleatória), exercita
// login, projetos, bugs, kanban, histórico, comentários e uploads.
// Sai com código 1 se qualquer verificação falhar — é isso que o CI usa.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url)).replace(/[\\/]test$/i, '');

// mesmo segredo que o servidor usa quando JWT_SECRET não está definido
const JWT_SECRET_DEFAULT = process.env.JWT_SECRET || 'troque-este-segredo-jwt-em-producao';
const DB_FILE = path.join(os.tmpdir(), `bugtracker-smoke-${process.pid}-${crypto.randomBytes(6).toString('hex')}.db`);
const PORT = 39000 + crypto.randomInt(1, 5000);

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${extra && !ok ? ` (${extra})` : ''}`);
  if (!ok) failed++;
};

// PNG de 1x1 transparente (bytes válidos para o fileFilter do multer)
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const env = { ...process.env, PORT: String(PORT), BUGTRACKER_DB: DB_FILE, NODE_ENV: 'test' };
let server = null;

try {
  // 1) sobe o servidor isolado
  server = spawn('node', ['src/index.js'], { cwd: SERVER_DIR, env, stdio: 'ignore' });

  // espera o health responder (porta aleatória ⇒ pequena chance de EADDRINUSE)
  let healthy = false;
  for (let i = 0; i < 60 && !healthy; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/api/health`);
      healthy = r.ok && (await r.json()).ok === true;
    } catch { /* ainda não subiu */ }
    if (!healthy) await new Promise((res) => setTimeout(res, 100));
  }
  check('servidor sobe e /api/health responde', healthy);
  if (!healthy) throw new Error('servidor não ficou de pé');

  const base = `http://127.0.0.1:${PORT}/api`;
  const post = (p, body, hdrs = {}) => fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...hdrs }, body: JSON.stringify(body) });

  // 2) cria o usuário de teste via seed
  const seeded = spawnSync('node', ['src/seed.js', 'smoke@example.com', 'senha12345', 'Smoke Test'], { cwd: SERVER_DIR, env, encoding: 'utf8' });
  check('seed cria usuário inicial', seeded.status === 0 && /Usuario criado|ja existe/i.test(seeded.stdout || ''), seeded.stderr);

  // 3) login (e login errado deve falhar)
  const login = await post('/auth/login', { email: 'smoke@example.com', password: 'senha12345' }).then((r) => r.json());
  check('login funciona e retorna token', !!login.token && login.user?.email === 'smoke@example.com');
  const bad = await post('/auth/login', { email: 'smoke@example.com', password: 'senhaerrada123' });
  check('senha errada => 401', bad.status === 401);

  const auth = { Authorization: `Bearer ${login.token}` };

  // 4) projeto + bug com atribuído
  const proj = await post('/projects', { name: 'Projeto Smoke', color: '#123456' }, auth).then((r) => r.json());
  check('criar projeto', proj.id > 0);
  const bug = await post(`/projects/${proj.id}/bugs`, { title: 'Bug de fumaça', description: 'linha\numa descrição', severity: 'critical', assignee: 'Ana' }, auth).then((r) => r.json());
  check('criar bug (severity critical)', bug.id > 0);
  check('campo assignee gravado', bug.assignee === 'Ana');

  const badSev = await post(`/projects/${proj.id}/bugs`, { title: 'x', severity: 'foo' }, auth);
  check('severidade inválida => 400', badSev.status === 400);

  // 5) kanban (PATCH de status) + histórico registra a mudança
  const st = await fetch(`${base}/bugs/${bug.id}`, { method: 'PATCH', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'in_progress' }) });
  check('kanban PATCH status -> in_progress', st.ok);
  const asg = await fetch(`${base}/bugs/${bug.id}`, { method: 'PATCH', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ assignee: 'Bruno' }) });
  check('PATCH assignee ok', asg.ok);

  const hist = await fetch(`${base}/bugs/${bug.id}/history`, { headers: auth }).then((r) => r.json());
  check('histórico registra status', Array.isArray(hist) && hist.some((h) => h.field === 'status' && h.new_value === 'in_progress'));
  check('histórico registra assignee (Ana -> Bruno)', hist.some((h) => h.field === 'assignee' && h.old_value === 'Ana' && h.new_value === 'Bruno'));

  // 5b) labels/tags
  const tagRes = await post(`/projects/${proj.id}/bugs`, { title: 'Bug com labels', description: 'teste de label', labels: ['UI', 'regressão'] }, auth);
  check('criar bug com labels (201)', tagRes.status === 201);
  const tagged = await tagRes.json();
  check('labels retornam no bug', Array.isArray(tagged.labels) && tagged.labels.length === 2);

  const byLabel = await fetch(`${base}/projects/${proj.id}/bugs?labels=ui`, { headers: auth }).then((r) => r.json());
  check('filtrar por label (case-insensitive)', byLabel.some((b) => b.title === 'Bug com labels'));

  const projLabels = await fetch(`${base}/projects/${proj.id}/labels`, { headers: auth }).then((r) => r.json());
  check('listar labels do projeto', Array.isArray(projLabels) && projLabels.some((l) => l.name === 'ui' && l.count >= 1));

  const badLabelRes = await post(`/projects/${proj.id}/bugs`, { title: 'Label inválida', labels: 'nao-e-array' }, auth);
  check('labels não-array não quebram (201)', badLabelRes.status === 201);

  const retagRes = await fetch(`${base}/bugs/${tagged.id}`, { method: 'PATCH', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ labels: ['backend'] }) });
  check('trocar labels via PATCH (200)', retagRes.status === 200);

  const tagHist = await fetch(`${base}/bugs/${tagged.id}/history`, { headers: auth }).then((r) => r.json());
  check('histórico registra mudança de labels', tagHist.some((h) => h.field === 'labels' && /regressão/.test(h.old_value ?? '') && /backend/.test(h.new_value ?? '')));

  // filtro por responsável (parcial, case-insensitive) — o bug principal virou 'Bruno'
  const byAssignee = await fetch(`${base}/projects/${proj.id}/bugs?assignee=Br`, { headers: auth }).then((r) => r.json());
  check('filtrar por responsável (parcial)', byAssignee.some((b) => b.assignee === 'Bruno'));

  // 6) comentários
  const com = await post(`/bugs/${bug.id}/comments`, { text: 'reproduzi no Chrome 125' }, auth);
  check('comentar (201)', com.status === 201);
  const comments = await fetch(`${base}/bugs/${bug.id}/comments`, { headers: auth }).then((r) => r.json());
  check('listar comentários', Array.isArray(comments) && comments.length === 1 && /Chrome/.test(comments[0].text));
  const emptyCom = await post(`/bugs/${bug.id}/comments`, { text: '   ' }, auth);
  check('comentário vazio => 400', emptyCom.status === 400);

  // 7) upload de screenshot (multipart, campo image)
  const fd = new FormData();
  fd.append('image', new Blob([Buffer.from(PNG_B64, 'base64')], { type: 'image/png' }), 'fumaça.png');
  const up = await fetch(`${base}/bugs/${bug.id}/screenshots`, { method: 'POST', headers: auth, body: fd });
  check('upload de screenshot (201)', up.status === 201);
  const files = await fetch(`${base}/bugs/${bug.id}/files`, { headers: auth }).then((r) => r.json());
  check('listar arquivos do bug', Array.isArray(files) && files.length === 1 && files[0].url?.startsWith('/uploads/'));

  // 8) imagem só com token (sem header => 401; Bearer ou ?token= => 200)
  const imgNoTok = await fetch(`http://127.0.0.1:${PORT}${files[0].url}`);
  check('imagem sem token => 401', imgNoTok.status === 401);
  const imgTok = await fetch(`http://127.0.0.1:${PORT}${files[0].url}`, { headers: auth });
  check('imagem com Bearer => 200', imgTok.status === 200);
  const imgQ = await fetch(`http://127.0.0.1:${PORT}${files[0].url}?token=${login.token}`);
  check('imagem via ?token= => 200 (para <img>)', imgQ.status === 200);

  // 9) isolamento entre usuários: outro usuário não vê nem mexe no bug
  const reg = await post('/auth/register', { name: 'Outro', email: `outro-${crypto.randomBytes(4).toString('hex')}@x.com`, password: 'senha12345' }).then((r) => r.json());
  check('registrar novo usuário', !!reg.token);

  // token assinado válido, porém para usuário que não existe no banco => 401
  const ghostTok = jwt.sign({ id: 9999, name: 'Fantasma' }, JWT_SECRET_DEFAULT);
  const ghostMe = await fetch(`${base}/auth/me`, { headers: { Authorization: `Bearer ${ghostTok}` } });
  check('token de usuário inexistente => 401 (sem insert fantasma)', ghostMe.status === 401);
  const otherAuth = { Authorization: `Bearer ${reg.token}` };
  const otherView = await fetch(`${base}/bugs/${bug.id}`, { headers: otherAuth }); // PATCH de outro usuário
  const otherPatch = await fetch(`${base}/bugs/${bug.id}`, { method: 'PATCH', headers: { ...otherAuth, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'hacked' }) });
  check('outro usuário não altera bug alheio (404)', otherPatch.status === 404);

  // 10) limpeza via API (remove o arquivo do disco de uploads também)
  const del = await fetch(`${base}/files/${files[0].id}`, { method: 'DELETE', headers: auth });
  check('excluir arquivo (204)', del.status === 204);

  // ── Sprints (bloco auto-contido; cria projeto próprios) ──
  const spAuth = { Authorization: 'Bearer ' + login.token };
  const jsonH = { ...spAuth, 'Content-Type': 'application/json' };
  const spProj = await (await fetch(`http://127.0.0.1:${PORT}/api/projects`, { method: 'POST', headers: jsonH, body: JSON.stringify({ name: 'Sprint Smoke' }) })).json();
  const s1res = await fetch(`http://127.0.0.1:${PORT}/api/projects/${spProj.id}/sprints`, { method: 'POST', headers: jsonH, body: JSON.stringify({ name: 'Sprint 1', start_date: '2026-12-01', end_date: '2026-12-31' }) });
  const s1 = s1res.ok ? await s1res.json() : {};
  check('criar sprint (201, planejado)', s1res.status === 201 && !!s1.id && s1.status === 'planejado');
  const act1 = await fetch(`http://127.0.0.1:${PORT}/api/sprints/${s1.id ?? 0}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ status: 'ativo' }) });
  check('ativar sprint 1 (200)', act1.status === 200);
  const s2res = await fetch(`http://127.0.0.1:${PORT}/api/projects/${spProj.id}/sprints`, { method: 'POST', headers: jsonH, body: JSON.stringify({ name: 'Sprint 2' }) });
  const s2 = s2res.ok ? await s2res.json() : {};
  const dup = await fetch(`http://127.0.0.1:${PORT}/api/sprints/${s2.id ?? 0}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ status: 'ativo' }) });
  check('segundo ativo => 409', dup.status === 409);
  const badDate = await fetch(`http://127.0.0.1:${PORT}/api/projects/${spProj.id}/sprints`, { method: 'POST', headers: jsonH, body: JSON.stringify({ name: 'X', start_date: '31-12-2026' }) });
  check('data malformada => 400', badDate.status === 400);

  // ejetar ao deletar + cascade de projeto (Review Focus #1 e #2)
  const bugX = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${spProj.id}/bugs`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: 'Bug do sprint' }) })).json();
  const delS = await fetch(`http://127.0.0.1:${PORT}/api/sprints/${s1.id ?? 0}`, { method: 'DELETE', headers: spAuth });
  check('deletar sprint (200)', delS.status === 200);
  const back = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${spProj.id}/bugs`, { headers: spAuth })).json();
  check('bug sobrevive e volta ao backlog após delete', Array.isArray(back) && back.some((b) => b.id === bugX.id && !b.sprint_id));

  // viewer não escreve sprints (writeGuard roda antes do ownership, 403 garantido — Review Focus #3)
  const vEmail = `view-${crypto.randomBytes(4).toString('hex')}@x.com`;
  await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'View', email: vEmail, password: 'senha12345' }) });
  const vuAuth = await (await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: vEmail, password: 'senha12345' }) })).json();
  // rebaixa para viewer antes de tentar escrever (usuários novos nascem editor)
  await fetch(`${base}/users/me/role`, { method: 'PATCH', headers: { Authorization: `Bearer ${vuAuth.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'viewer' }) });
  const vSprint = await fetch(`http://127.0.0.1:${PORT}/api/projects/${spProj.id}/sprints`, { method: 'POST', headers: { Authorization: `Bearer ${vuAuth.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'X' }) });
  check('viewer cria sprint => 403', vSprint.status === 403);

  const delProj = await fetch(`http://127.0.0.1:${PORT}/api/projects/${spProj.id}`, { method: 'DELETE', headers: spAuth });
  check('excluir projeto com sprints (204)', delProj.status === 204);

  // ── points/sprint_id + filtro por atribuição (Task 3; projeto próprio pois spProj já foi deletado) ──
  const p3res = await fetch(`http://127.0.0.1:${PORT}/api/projects`, { method: 'POST', headers: jsonH, body: JSON.stringify({ name: 'Pontos Test' }) });
  const p3 = p3res.ok ? await p3res.json() : {};
  const mk = await fetch(`http://127.0.0.1:${PORT}/api/projects/${p3.id ?? 0}/bugs`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: 'Pontuado', points: 5 }) });
  const mkB = mk.ok ? await mk.json() : {};
  check('criar bug com pontos e gravar valor (201)', mk.status === 201 && mkB.points === 5);
  const badP = await fetch(`http://127.0.0.1:${PORT}/api/projects/${p3.id ?? 0}/bugs`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: 'Negativo', points: -5 }) });
  check('pontos negativo => 400 (Review Focus #4)', badP.status === 400);

  // sprint_id entra no bug e a lista filtra por atribuição (Interfaces do Task 3)
  const sf = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${p3.id ?? 0}/sprints`, { method: 'POST', headers: jsonH, body: JSON.stringify({ name: 'Sprint F' }) })).json();
  const assigned = await fetch(`http://127.0.0.1:${PORT}/api/bugs/${mkB.id ?? 0}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ sprint_id: sf.id ?? 0 }) });
  check('PATCH sprint_id funciona (200)', assigned.status === 200);
  const inSprint = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${p3.id ?? 0}/bugs?sprint=${sf.id}`, { headers: spAuth })).json();
  const backlog = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${p3.id ?? 0}/bugs?sprint=backlog`, { headers: spAuth })).json();
  check('bug pontuado aparece no filtro do sprint', Array.isArray(inSprint) && inSprint.some((b) => b.id === mkB.id));
  check('filtro backlog exclui o bug atribuído', Array.isArray(backlog) && !backlog.some((b) => b.id === mkB.id));

  // pontos no histórico de edição do PATCH (Interfaces do Task 3: campo 'points')
  const repP = await fetch(`http://127.0.0.1:${PORT}/api/bugs/${mkB.id ?? 0}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ points: 8 }) });
  check('PATCH pontos (200) e valor gravado', repP.status === 200 && (await repP.json()).points === 8);
  const phist = await (await fetch(`http://127.0.0.1:${PORT}/api/bugs/${mkB.id ?? 0}/history`, { headers: spAuth })).json();
  check('histórico registra mudança de points', Array.isArray(phist) && phist.some((h) => h.field === 'points' && h.new_value === '8'));

  // ── burndown retroativo (Task 4; projeto próprio como no Task 3) ──
  const pb = await fetch(`http://127.0.0.1:${PORT}/api/projects`, { method: 'POST', headers: jsonH, body: JSON.stringify({ name: 'Burndown Test' }) });
  const pB = pb.ok ? await pb.json() : {};
  const sd = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${pB.id ?? 0}/sprints`, { method: 'POST', headers: jsonH, body: JSON.stringify({ name: 'Sprint B', start_date: '2026-11-01', end_date: '2026-11-30' }) })).json();
  const bp = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${pB.id ?? 0}/bugs`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: 'B5', points: 5 }) })).json();
  await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bp.id ?? 0}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ sprint_id: sd.id ?? 0 }) }); // atribuir ao sprint antes de fechar (o snippet do plano esqueceu isso)
  await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bp.id ?? 0}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ status: 'closed' }) });
  const bdres = await fetch(`http://127.0.0.1:${PORT}/api/sprints/${sd.id ?? 0}/burndown`, { headers: spAuth });
  const bd = bdres.ok ? await bdres.json() : {};
  check('burndown forma', bdres.status === 200 && Array.isArray(bd.actual) && Array.isArray(bd.ideal) && bd.total === 5);
  check('burndown ideal termina em 0 e começa >= actual[0]', Array.isArray(bd.ideal) && (bd.ideal.at(-1)?.remaining ?? -1) === 0 && (bd.ideal[0]?.remaining ?? Infinity) >= (bd.actual[0]?.remaining ?? Infinity));

  // burndown de sprint sem bugs: total 0, curva plana
  const sC = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${pB.id ?? 0}/sprints`, { method: 'POST', headers: jsonH, body: JSON.stringify({ name: 'Sprint C' }) })).json();
  const bdCres = await fetch(`http://127.0.0.1:${PORT}/api/sprints/${sC.id ?? 0}/burndown`, { headers: spAuth });
  const bdC = bdCres.ok ? await bdCres.json() : {};
  check('burndown de sprint vazio não quebra (total 0)', Array.isArray(bdC.actual) && bdC.total === 0);

  // ── Revisão final: PATCH de sprint rejeita data malformada; burndown ignora bug reaberto ──
  const pr = await fetch(`http://127.0.0.1:${PORT}/api/projects`, { method: 'POST', headers: jsonH, body: JSON.stringify({ name: 'Review Fix' }) });
  const pR = pr.ok ? await pr.json() : {};
  const sR = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${pR.id ?? 0}/sprints`, { method: 'POST', headers: jsonH, body: JSON.stringify({ name: 'Sprint R', start_date: '2026-12-01', end_date: '2026-12-31' }) })).json();
  const badDateR = await fetch(`http://127.0.0.1:${PORT}/api/sprints/${sR.id ?? 0}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ start_date: '31-12-2026' }) });
  check('PATCH sprint com data inválida responde 400 (não apaga silenciosamente)', badDateR.status === 400);

  const bR = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${pR.id ?? 0}/bugs`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: 'R1', points: 5 }) })).json();
  await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bR.id ?? 0}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ sprint_id: sR.id ?? 0 }) });
  await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bR.id ?? 0}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ status: 'closed' }) });
  await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bR.id ?? 0}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ status: 'open' }) }); // reabre depois de fechar
  const bdRres = await fetch(`http://127.0.0.1:${PORT}/api/sprints/${sR.id ?? 0}/burndown`, { headers: spAuth });
  const bdR = bdRres.ok ? await bdRres.json() : {};
  check('burndown ignora bug reaberto (restante volta ao total)', bdRres.status === 200 && (bdR.actual?.at(-1)?.remaining ?? -1) === 5);

  // bug fechado dentro da janela decreta o restante (sprint separado: RED isolado do gate de reabertura)
  const sR2 = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${pR.id ?? 0}/sprints`, { method: 'POST', headers: jsonH, body: JSON.stringify({ name: 'Sprint R2', start_date: '2026-12-01', end_date: '2026-12-31' }) })).json();
  const bR2 = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${pR.id ?? 0}/bugs`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: 'R2', points: 3 }) })).json();
  await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bR2.id ?? 0}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ sprint_id: sR2.id ?? 0 }) });
  await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bR2.id ?? 0}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ status: 'closed' }) });
  const bdR2res = await fetch(`http://127.0.0.1:${PORT}/api/sprints/${sR2.id ?? 0}/burndown`, { headers: spAuth });
  const bdR2 = bdR2res.ok ? await bdR2res.json() : {};
  check('bug fechado dentro da janela decrementa o restante', bdR2res.status === 200 && bdR2.total === 3 && (bdR2.actual?.at(-1)?.remaining ?? -1) === 0);

  // ── tasks (board Trello) ──
  const pt = await fetch(`http://127.0.0.1:${PORT}/api/projects`, { method: 'POST', headers: jsonH, body: JSON.stringify({ name: 'Tasks Test' }) });
  const pT = pt.ok ? await pt.json() : {};
  const bT = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${pT.id ?? 0}/bugs`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: 'Bug com checklist' }) })).json();

  const t1 = await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bT.id ?? 0}/tasks`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: '  reproduzir  ' }) });
  const t1j = t1.ok ? await t1.json() : {};
  check('POST task cria (201) e trim o título', t1.status === 201 && t1j.title === 'reproduzir');
  const t2 = await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bT.id ?? 0}/tasks`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: 'corrigir' }) });
  const t2j = t2.ok ? await t2.json() : {};
  check('POST segunda task (201)', t2.status === 201);
  const tEmpty = await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bT.id ?? 0}/tasks`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: '   ' }) });
  check('POST task título só espaços => 400', tEmpty.status === 400);
  const tLong = await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bT.id ?? 0}/tasks`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: 'x'.repeat(201) }) });
  check('POST task título > 200 => 400', tLong.status === 400);
  const tList = await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bT.id ?? 0}/tasks`, { headers: spAuth });
  const tListJ = tList.ok ? await tList.json() : [];
  check('GET tasks ordenado por position,id', Array.isArray(tListJ) && tListJ.length === 2 && tListJ[0].title === 'reproduzir' && tListJ[1].title === 'corrigir');

  const dBool = await fetch(`http://127.0.0.1:${PORT}/api/tasks/${t1j.id ?? 0}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ done: true }) });
  check('PATCH done boolean => 200 e done=1', dBool.status === 200 && (await dBool.json()).done === 1);
  const dNum = await fetch(`http://127.0.0.1:${PORT}/api/tasks/${t1j.id ?? 0}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ done: 0 }) });
  check('PATCH done 0/1 => 200 e done=0', dNum.status === 200 && (await dNum.json()).done === 0);
  const dBad = await fetch(`http://127.0.0.1:${PORT}/api/tasks/${t1j.id ?? 0}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ done: 'yes' }) });
  check('PATCH done formato inválido => 400', dBad.status === 400);
  const tWs = await fetch(`http://127.0.0.1:${PORT}/api/tasks/${t1j.id ?? 0}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ title: '   ' }) });
  check('PATCH title só espaços => no-op (título intacto)', tWs.status === 200 && (await tWs.json()).title === 'reproduzir');
  const tMiss = await fetch(`http://127.0.0.1:${PORT}/api/tasks/999999`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ done: 1 }) });
  check('PATCH task inexistente => 404', tMiss.status === 404);

  // ruling 14: contagens task_count/tasks_done vêm na listagem (sem N+1), no rosto dos cards
  const cntB = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${pT.id ?? 0}/bugs`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: 'Bug com contagem' }) })).json();
  await fetch(`http://127.0.0.1:${PORT}/api/bugs/${cntB.id ?? 0}/tasks`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: 'a' }) });
  await fetch(`http://127.0.0.1:${PORT}/api/bugs/${cntB.id ?? 0}/tasks`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: 'b' }) });
  await fetch(`http://127.0.0.1:${PORT}/api/bugs/${cntB.id ?? 0}/tasks`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: 'c' }) });
  await fetch(`http://127.0.0.1:${PORT}/api/tasks/${(await (await fetch(`http://127.0.0.1:${PORT}/api/bugs/${cntB.id ?? 0}/tasks`, { headers: spAuth })).json())[1].id}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ done: 1 }) });
  const listCnt = (await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${pT.id ?? 0}/bugs`, { headers: spAuth })).json()).find((b) => b.id === cntB.id);
  check('listagem traz task_count/tasks_done (ruling 14)', listCnt?.task_count === 3 && listCnt?.tasks_done === 1);
  const semT = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${pT.id ?? 0}/bugs`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: 'Sem tasks' }) })).json();
  const listBug = (await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${pT.id ?? 0}/bugs`, { headers: spAuth })).json()).find((b) => b.id === semT.id);
  check('bug sem tasks conta 0/0', listBug?.task_count === 0 && listBug?.tasks_done === 0);

  // ruling 7: o caminho do quick-add (POST com status + PATCH sprint_id) cai no filtro do sprint
  const qaP = await (await fetch(`http://127.0.0.1:${PORT}/api/projects`, { method: 'POST', headers: jsonH, body: JSON.stringify({ name: 'QuickAdd Path' }) })).json();
  const qaS = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${qaP.id ?? 0}/sprints`, { method: 'POST', headers: jsonH, body: JSON.stringify({ name: 'Sprint QA' }) })).json();
  const qaB = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${qaP.id ?? 0}/bugs`, { method: 'POST', headers: jsonH, body: JSON.stringify({ title: 'QA card', status: 'in_progress' }) })).json();
  await fetch(`http://127.0.0.1:${PORT}/api/bugs/${qaB.id ?? 0}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ sprint_id: qaS.id ?? 0 }) });
  const qaIn = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${qaP.id ?? 0}/bugs?sprint=${qaS.id}`, { headers: spAuth })).json();
  const qaBack = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${qaP.id ?? 0}/bugs?sprint=backlog`, { headers: spAuth })).json();
  check('caminho do quick-add: bug com status no sprint aparece no filtro e sai do backlog', Array.isArray(qaIn) && qaIn.some((b) => b.id === qaB.id && b.status === 'in_progress') && Array.isArray(qaBack) && !qaBack.some((b) => b.id === qaB.id));

  // ruling 12: task não pode bumpar updated_at do bug (board não pode reordenar)
  const bBefore = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${pT.id ?? 0}/bugs`, { headers: spAuth })).json();
  const upBefore = bBefore.find((b) => b.id === bT.id)?.updated_at;
  await fetch(`http://127.0.0.1:${PORT}/api/tasks/${t2j.id ?? 0}`, { method: 'PATCH', headers: jsonH, body: JSON.stringify({ done: 1 }) });
  const bAfter = await (await fetch(`http://127.0.0.1:${PORT}/api/projects/${pT.id ?? 0}/bugs`, { headers: spAuth })).json();
  check('mutação de task não muda updated_at do bug (ruling 12)', bAfter.find((b) => b.id === bT.id)?.updated_at === upBefore);

  // posse: usuário de outro projeto não enxerga/edita tasks
  const otherEmail = `other-${crypto.randomBytes(4).toString('hex')}@x.com`;
  await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Other', email: otherEmail, password: 'senha12345' }) });
  const otherLoginRes = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: otherEmail, password: 'senha12345' }) });
  const otherLogin = await otherLoginRes.json();
  const otherAuth2 = { Authorization: 'Bearer ' + otherLogin.token };
  const steal = await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bT.id ?? 0}/tasks`, { method: 'POST', headers: { ...otherAuth2, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'roubar' }) });
  check('task de bug alheio => 404', steal.status === 404);
  const stealPatch = await fetch(`http://127.0.0.1:${PORT}/api/tasks/${t1j.id ?? 0}`, { method: 'PATCH', headers: { ...otherAuth2, 'Content-Type': 'application/json' }, body: JSON.stringify({ done: 1 }) });
  check('PATCH task de bug alheio => 404', stealPatch.status === 404);

  // viewer não escreve
  const vEmail2 = `view2-${crypto.randomBytes(4).toString('hex')}@x.com`;
  await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'V2', email: vEmail2, password: 'senha12345' }) });
  const v2Res = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: vEmail2, password: 'senha12345' }) });
  const v2 = await v2Res.json();
  await fetch(`${base}/users/me/role`, { method: 'PATCH', headers: { Authorization: `Bearer ${v2.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'viewer' }) });
  const vPost = await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bT.id ?? 0}/tasks`, { method: 'POST', headers: { Authorization: `Bearer ${v2.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'x' }) });
  check('viewer POST task => 403', vPost.status === 403);

  // DELETE + CASCADE
  const delT = await fetch(`http://127.0.0.1:${PORT}/api/tasks/${t2j.id ?? 0}`, { method: 'DELETE', headers: spAuth });
  check('DELETE task => 204', delT.status === 204);
  const tList2res = await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bT.id ?? 0}/tasks`, { headers: spAuth });
  const tList2 = tList2res.ok ? await tList2res.json() : [];
  check('task apagada some da lista', Array.isArray(tList2) && tList2.length === 1);
  const delBug = await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bT.id ?? 0}`, { method: 'DELETE', headers: spAuth });
  const tAfterBug = await fetch(`http://127.0.0.1:${PORT}/api/bugs/${bT.id ?? 0}/tasks`, { headers: spAuth });
  check('deletar bug => tasks caem (GET 404, sem erro no servidor)', delBug.ok && tAfterBug.status === 404);
} catch (err) {
  console.error('Erro inesperado:', err.message);
  failed++;
} finally {
  server?.kill();
  try { fs.rmSync(DB_FILE, { force: true }); } catch {}
}

console.log(failed === 0 ? '\n✅ Todos os testes passaram' : `\n❌ ${failed} verificação(ões) falharam`);
process.exit(failed === 0 ? 0 : 1);
