const TOKEN_KEY = 'bugtracker_token';

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t) => localStorage.setItem(TOKEN_KEY, t);
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

// Cliente HTTP simples: injeta o token JWT e traduz erros em exceptions.
export default async function api(path, { method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const token = getToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(`/api${path}`, {
    method,
    headers,
    body: body != null ? JSON.stringify(body) : undefined,
  });

  // corpo vazio vira null (nunca {}) — um {} truthy enganaria sessões inválidas
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `Erro ${res.status}`);
  return data;
}

// Upload multipart (FormData): o navegador cuida do boundary, nao informe Content-Type.
export async function apiFormData(path, formData) {
  const headers = {};
  const token = getToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(`/api${path}`, { method: 'POST', headers, body: formData });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Erro ${res.status}`);
  return data;
}

// URLs de imagens precisam do token na query (nao da header), pois <img> nao envia headers.
export const imgSrc = (p) => `${p}${p.includes('?') ? '&' : '?'}token=${getToken()}`;
