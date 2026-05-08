require('dotenv').config();
const express = require('express');
const fetch = require('node-fetch');
const path = require('path');
const app = express();

app.use(express.json());

app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Content-Type');
  res.header('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

// ── Config ────────────────────────────────────────────────────────────────────
const FIVE9_AUTH   = process.env.FIVE9_AUTH;   // Basic base64 user:pass
const FIVE9_DOMAIN = process.env.FIVE9_DOMAIN || 'app.five9.com';
const ZD_DOMAIN    = process.env.ZENDESK_DOMAIN; // e.g. company.zendesk.com
const ZD_AUTH      = process.env.ZENDESK_AUTH;   // Basic base64 email/token:token
const ZD_VIEW_IDS  = (process.env.ZENDESK_VIEW_IDS || '').split(',').filter(Boolean);

function requireEnv(...keys) {
  const missing = keys.filter(k => !process.env[k]);
  if (missing.length) return `Variáveis de ambiente faltando: ${missing.join(', ')}`;
  return null;
}

// ── Five9 ─────────────────────────────────────────────────────────────────────
app.get('/five9/agents', async (req, res) => {
  const err = requireEnv('FIVE9_AUTH');
  if (err) return res.status(500).json({ error: err });

  try {
    const url = `https://${FIVE9_DOMAIN}/appsvcs/rs/svc/orgs/0/supervisors/statistics`;
    const r = await fetch(url, {
      headers: { Authorization: `Basic ${FIVE9_AUTH}`, Accept: 'application/json' },
    });
    if (!r.ok) return res.status(r.status).json({ error: `Five9 ${r.status}`, detail: await r.text() });
    res.json(await r.json());
  } catch (e) {
    res.status(500).json({ error: 'Erro ao chamar Five9', detail: e.message });
  }
});

app.get('/five9/queues', async (req, res) => {
  const err = requireEnv('FIVE9_AUTH');
  if (err) return res.status(500).json({ error: err });

  try {
    const url = `https://${FIVE9_DOMAIN}/appsvcs/rs/svc/orgs/0/supervisors/acds_statistics`;
    const r = await fetch(url, {
      headers: { Authorization: `Basic ${FIVE9_AUTH}`, Accept: 'application/json' },
    });
    if (!r.ok) return res.status(r.status).json({ error: `Five9 ${r.status}`, detail: await r.text() });
    res.json(await r.json());
  } catch (e) {
    res.status(500).json({ error: 'Erro ao chamar Five9 queues', detail: e.message });
  }
});

// ── Zendesk ───────────────────────────────────────────────────────────────────
async function zdFetch(path) {
  const r = await fetch(`https://${ZD_DOMAIN}/api/v2${path}`, {
    headers: { Authorization: `Basic ${ZD_AUTH}`, Accept: 'application/json' },
  });
  if (!r.ok) throw Object.assign(new Error(`Zendesk ${r.status}`), { status: r.status, body: await r.text() });
  return r.json();
}

app.get('/zendesk/tickets', async (req, res) => {
  const err = requireEnv('ZENDESK_DOMAIN', 'ZENDESK_AUTH');
  if (err) return res.status(500).json({ error: err });

  try {
    const statuses = ['new', 'open', 'pending', 'hold', 'solved'];
    const counts = await Promise.all(
      statuses.map(s =>
        zdFetch(`/search/count?query=type:ticket+status:${s}`)
          .then(d => ({ status: s, count: d.count }))
          .catch(() => ({ status: s, count: null }))
      )
    );
    res.json(counts);
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message, detail: e.body });
  }
});

app.get('/zendesk/views', async (req, res) => {
  const err = requireEnv('ZENDESK_DOMAIN', 'ZENDESK_AUTH');
  if (err) return res.status(500).json({ error: err });

  try {
    let viewIds = ZD_VIEW_IDS;

    // Se não configurou IDs específicos, busca as primeiras views ativas
    if (!viewIds.length) {
      const data = await zdFetch('/views/active?per_page=20');
      viewIds = (data.views || []).map(v => String(v.id));
    }

    const views = await Promise.all(
      viewIds.map(id =>
        Promise.all([
          zdFetch(`/views/${id}`).catch(() => null),
          zdFetch(`/views/${id}/count`).catch(() => ({ view_count: { value: null } })),
        ]).then(([meta, cnt]) => ({
          id,
          title: meta?.view?.title || `View ${id}`,
          count: cnt?.view_count?.value ?? null,
        }))
      )
    );
    res.json(views);
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message, detail: e.body });
  }
});

// ── Dashboard unificado ────────────────────────────────────────────────────────
app.get('/dashboard/data', async (req, res) => {
  const [agents, queues, tickets, views] = await Promise.allSettled([
    fetch(`http://localhost:${PORT}/five9/agents`).then(r => r.json()),
    fetch(`http://localhost:${PORT}/five9/queues`).then(r => r.json()),
    fetch(`http://localhost:${PORT}/zendesk/tickets`).then(r => r.json()),
    fetch(`http://localhost:${PORT}/zendesk/views`).then(r => r.json()),
  ]);

  res.json({
    timestamp: new Date().toISOString(),
    five9: {
      agents: agents.status === 'fulfilled' ? agents.value : { error: agents.reason?.message },
      queues: queues.status === 'fulfilled' ? queues.value : { error: queues.reason?.message },
    },
    zendesk: {
      tickets: tickets.status === 'fulfilled' ? tickets.value : { error: tickets.reason?.message },
      views:   views.status   === 'fulfilled' ? views.value   : { error: views.reason?.message },
    },
  });
});

// ── Demo data ─────────────────────────────────────────────────────────────────
app.get('/dashboard/demo', (req, res) => {
  res.json({
    timestamp: new Date().toISOString(),
    five9: {
      agents: [
        { currentState: 'READY',     name: 'Ana Lima' },
        { currentState: 'READY',     name: 'Carlos Souza' },
        { currentState: 'READY',     name: 'Mariana Costa' },
        { currentState: 'ON_CALL',   name: 'Pedro Rocha' },
        { currentState: 'ON_CALL',   name: 'Juliana Ferreira' },
        { currentState: 'ON_CALL',   name: 'Rafael Mendes' },
        { currentState: 'ON_CALL',   name: 'Camila Dias' },
        { currentState: 'NOT_READY', name: 'Bruno Alves' },
        { currentState: 'NOT_READY', name: 'Fernanda Reis' },
        { currentState: 'LOGOUT',    name: 'Thiago Nunes' },
      ],
      queues: [
        { name: 'Rede Credenciada',  callsInQueue: 3 },
        { name: 'Autorizações',      callsInQueue: 7 },
        { name: 'SAC Geral',         callsInQueue: 1 },
        { name: 'Urgência',          callsInQueue: 0 },
        { name: 'Reembolso',         callsInQueue: 2 },
      ],
    },
    zendesk: {
      tickets: [
        { status: 'new',     count: 12 },
        { status: 'open',    count: 47 },
        { status: 'pending', count: 23 },
        { status: 'hold',    count: 5  },
        { status: 'solved',  count: 134 },
      ],
      views: [
        { id: '1', title: 'Meus tickets abertos',       count: 8  },
        { id: '2', title: 'Sem resposta há +24h',        count: 15 },
        { id: '3', title: 'Escalonados',                 count: 3  },
        { id: '4', title: 'Aguardando cliente',          count: 23 },
      ],
    },
  });
});

// ── Frontend ──────────────────────────────────────────────────────────────────
app.use(express.static(path.join(__dirname, 'public')));
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'dashboard.html')));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Proxy rodando na porta ${PORT}`));
