const express = require('express');
const fetch = require('node-fetch');
const app = express();

app.use(express.json());

// Permite chamadas do browser (CORS)
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Five9-Domain, X-Five9-Queue');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

// Health check
app.get('/', (req, res) => res.json({ status: 'Five9 Proxy OK' }));

// Proxy principal — repassa para o Five9
app.get('/five9/agents', async (req, res) => {
  const auth   = req.headers['authorization'];
  const domain = req.headers['x-five9-domain'] || 'app.five9.com';
  const queue  = req.headers['x-five9-queue']  || '';

  if (!auth) return res.status(401).json({ error: 'Authorization header obrigatório' });

  try {
    const url = `https://${domain}/appsvcs/rs/svc/orgs/0/supervisors/statistics`;
    const response = await fetch(url, {
      headers: {
        'Authorization': auth,
        'Accept': 'application/json',
        'Content-Type': 'application/json',
      }
    });

    if (!response.ok) {
      const text = await response.text();
      return res.status(response.status).json({ error: `Five9 retornou ${response.status}`, detail: text });
    }

    const data = await response.json();
    res.json(data);

  } catch (err) {
    res.status(500).json({ error: 'Erro ao chamar o Five9', detail: err.message });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Proxy rodando na porta ${PORT}`));
