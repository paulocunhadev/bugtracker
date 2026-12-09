// features.mjs — regressao das APIs novas (banco isolado via BUGTRACKER_DB).
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';

const DB = pathDB();
function pathDB() { return process.env.BUGTRACKER_DB_TMP || os.tmpdir() + '/bugtrack-features-' + Date.now() + '.db'; }
const PORT = 3102;
const BASE = `http://127.0.0.1:${PORT}/api`;

const child = spawn(process.execPath, ['src/index.js'], { cwd: process.cwd(), env: { ...process.env, BUGTRACKER_DB: DB, PORT: String(PORT), WEBHOOK_TOKEN: 'tok-ci-123' } });
let failed = 0;
const check = (name, cond) => { if (!cond) { failed++; console.log('❌', name); } else console.log('✅', name); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function req(m, p, body, token) {
  const res = await fetch(BASE + p, { method: m, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => null) };
}

for (let i = 0; i < 60; i++) { try { await fetch(BASE + '/search'); break; } catch { await sleep(250); } }

const reg = await req('POST', '/auth/register', { name: 'Admin A', email: 'adminA@feat.dev', password: 'senha123' });
check('registrar usuario A', [200, 201].includes(reg.status));
let tA = (await req('POST', '/auth/login', { email: 'adminA@feat.dev', password: 'senha123' })).json?.token || '';
check('login A', !!tA);

const demote = await req('PATCH', '/users/me/role', { role: 'viewer' }, tA);
check('admin troca o proprio papel p/ viewer', demote.status === 200);
const blocked = await req('POST', '/projects', { name: 'x' }, tA);
check('viewer nao escreve (403)', blocked.status === 403);

tA = (await req('POST', '/auth/login', { email: 'adminA@feat.dev', password: 'senha123' })).json?.token || '';
const proj = await req('POST', '/projects', { name: 'Projeto Teste', description: '', color: '#6366f1' }, tA);
check('re-login devolve o admin e cria projeto', proj.status === 200 || proj.status === 201, false);
const pid = proj.json?.id ?? proj.json?.project_id ?? (Array.isArray(proj.json) ? proj.json[0]?.id : null);
if (!pid) check('pegar id do projeto', false); else check('pegar id do projeto', true);

const imp = await req('POST', `/projects/${pid}/import`, { items: [ { title: 'Bug de fumaça no login', severity: 'high', environment_os: 'Windows' }, { title: 'Bug secundario', severity: 'low', due_date: '2026-12-31' } ] }, tA);
check('import cria os 2 bugs', imp.json?.created === 2);

const all = await req('GET', '/bugs/all', null, tA);
const bugs = Array.isArray(all.json) ? all.json : [];
check('todos os bugs com project_name', bugs.length >= 2 && bugs.every(b => b.project_name));
check('ambiente e prazo gravados', bugs.some(b => b.environment_os === 'Windows') && bugs.some(b => b.due_date === '2026-12-31'));

const b1 = bugs.find(b => /fuma/i.test(b.title)), b2 = bugs.find(b => /secundari/i.test(b.title));
if (b1 && b2) {
  const rel = await req('POST', `/bugs/${b1.id}/relations`, { target_bug_id: b2.id, kind: 'blocked' }, tA);
  check('criar relação bloqueada', rel.status === 201 || rel.status === 200);
  const dup = await req('POST', `/bugs/${b1.id}/relations`, { target_bug_id: b2.id, kind: 'blocked' }, tA);
  check('relação duplicada recusada (409)', dup.status === 409);
  const self = await req('POST', `/bugs/${b1.id}/relations`, { target_bug_id: b1.id, kind: 'parent' }, tA);
  check('auto-relação recusada (400)', self.status === 400);
  const rels = await req('GET', `/bugs/${b1.id}/relations`, null, tA);
  check('listar relações com título alvo', Array.isArray(rels.json) && rels.json.length === 1 && !!rels.json[0].target_title);
}

const search = await req('GET', '/search?q=fumaça', null, tA);
check('busca global acha o bug', Array.isArray(search.json) && search.json.some(x => /fuma/i.test(x.title)));

const views = await req('POST', `/projects/${pid}/views`, { name: 'criticos', filters: { severityFilter: 'critical' } }, tA);
check('criar view salva (201)', views.status === 201);
const vlist = await req('GET', `/projects/${pid}/views`, null, tA);
check('listar views', Array.isArray(vlist.json) && vlist.json.some(v => v.name === 'criticos'));

const noTok = await fetch(`${BASE}/webhooks/ci`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project: 'Projeto Teste', title: 'CI falhou' }) });
check('webhook sem token recusa', noTok.status === 401);
const wrong = await fetch(`${BASE}/webhooks/ci`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-bugtrack-token': 'errado' }, body: JSON.stringify({ project: 'Projeto Teste', title: 'CI falhou' }) });
check('webhook token errado recusa', wrong.status === 401);
const okHook = await fetch(`${BASE}/webhooks/ci`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-bugtrack-token': 'tok-ci-123' }, body: JSON.stringify({ project: 'Projeto Teste', title: 'CI falhou na action', url: 'http://ex/run/1' }) });
check('webhook valido cria bug (201)', okHook.status === 201);

child.kill(); await sleep(200); try { fs.rmSync(DB, { force: true }); } catch {}
console.log(failed === 0 ? '\n✅ Todas as funções extras passaram' : `\n❌ ${failed} falhas`);
process.exit(failed === 0 ? 0 : 1);
