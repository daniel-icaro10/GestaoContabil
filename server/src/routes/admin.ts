import { X509Certificate } from 'node:crypto';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { all, get, insert, run } from '../db.js';
import { HttpError, grantedModules, idParam, publicUser, requireAdmin, requireAuth, type UserRow } from '../auth.js';
import {
  MODULE_IDS,
  getCoraConfig,
  getSettings,
  isCoraConfigured,
  saveCoraConfig,
  saveSettings,
  type CoraConfig,
} from '../settings.js';
import { cora, CORA_BASE_URLS } from '../cora.js';
import {
  applyPayment,
  cancelInvoice,
  getSubscription,
  issueInvoice,
  OPEN_STATUSES,
  planModules,
  subscriptionState,
  syncInvoice,
  runBillingJobs,
  type Invoice,
  type Plan,
} from '../billing.js';
import { env } from '../env.js';
import { companyData, serializeCompany } from './app.js';

export const adminRouter = Router();
adminRouter.use(requireAuth, requireAdmin);

const moduleList = z.array(z.enum(MODULE_IDS));

// ---------------- Painel ----------------

adminRouter.get('/stats', async (_req, res) => {
  const now = new Date().toISOString();
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const users = (await get<{ n: number }>(`SELECT COUNT(*) AS n FROM users WHERE role = 'user'`))!.n;
  const companies = (await get<{ n: number }>('SELECT COUNT(*) AS n FROM companies'))!.n;
  const activeSubs = (await get<{ n: number }>(
    'SELECT COUNT(*) AS n FROM subscriptions WHERE current_period_end >= ?',
    [now],
  ))!.n;
  const mrr = (await get<{ v: number }>(
    `SELECT COALESCE(SUM(p.price_cents::float8 / p.interval_months), 0) AS v
     FROM subscriptions s JOIN plans p ON p.id = s.plan_id WHERE s.current_period_end >= ?`,
    [now],
  ))!.v;
  const openInvoices = (await get<{ n: number; v: number }>(
    `SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS v FROM invoices WHERE applied = 0 AND status IN ('OPEN','LATE','IN_PAYMENT')`,
  ))!;
  const revenue30 = (await get<{ v: number }>(
    'SELECT COALESCE(SUM(amount_cents), 0) AS v FROM invoices WHERE applied = 1 AND paid_at >= ?',
    [since],
  ))!.v;
  const monthly = (
    await all<{ month: string; v: number }>(
    `SELECT to_char(paid_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month, SUM(amount_cents) AS v FROM invoices
     WHERE applied = 1 AND paid_at IS NOT NULL GROUP BY month ORDER BY month DESC LIMIT 12`,
  )).reverse();
  res.json({
    users,
    companies,
    activeSubs,
    mrrCents: Math.round(mrr),
    openInvoices: openInvoices.n,
    openAmountCents: openInvoices.v,
    revenue30Cents: revenue30,
    monthly,
    coraConfigured: isCoraConfigured(),
  });
});

// ---------------- Usuários e permissões ----------------

async function adminUserView(u: UserRow) {
  const sub = await getSubscription(u.id);
  const plan = sub ? await get<Plan>('SELECT name FROM plans WHERE id = ?', [sub.plan_id]) : undefined;
  const companies = (await get<{ n: number }>('SELECT COUNT(*) AS n FROM companies WHERE user_id = ?', [u.id]))!.n;
  return {
    ...(await publicUser(u)),
    // `modules` (de publicUser) são os efetivos; estes são só os liberados manualmente.
    grantedModules: grantedModules(u),
    companies,
    subscription: sub
      ? { state: subscriptionState(sub), periodEnd: sub.current_period_end, planId: sub.plan_id, planName: plan?.name ?? null }
      : null,
  };
}

adminRouter.get('/users', async (_req, res) => {
  const users = await all<UserRow>('SELECT * FROM users ORDER BY role, name');
  res.json(await Promise.all(users.map(adminUserView)));
});

const userBody = z.object({
  name: z.string().trim().min(2, 'Informe o nome'),
  email: z.string().trim().toLowerCase().email('E-mail inválido'),
  role: z.enum(['admin', 'user']),
  active: z.boolean().default(true),
  modules: moduleList,
  document: z.string().trim().optional().default(''),
  phone: z.string().trim().optional().default(''),
  password: z.string().optional().default(''),
});

adminRouter.post('/users', async (req, res) => {
  const b = userBody.parse(req.body);
  if (b.password.length < 6) throw new HttpError(400, 'A senha deve ter ao menos 6 caracteres');
  if (await get('SELECT id FROM users WHERE email = ?', [b.email])) throw new HttpError(409, 'E-mail já cadastrado');
  const lastId = await insert(
    `INSERT INTO users (name, email, password_hash, role, active, permissions, document, phone)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      b.name,
      b.email,
      bcrypt.hashSync(b.password, 10),
      b.role,
      b.active,
      JSON.stringify(b.modules),
      b.document.replace(/\D/g, '') || null,
      b.phone || null,
    ],
  );
  res.status(201).json(await adminUserView((await get<UserRow>('SELECT * FROM users WHERE id = ?', [lastId]))!));
});

adminRouter.put('/users/:id', async (req, res) => {
  const id = idParam(req);
  const user = await get<UserRow>('SELECT * FROM users WHERE id = ?', [id]);
  if (!user) throw new HttpError(404, 'Usuário não encontrado');
  const b = userBody.parse(req.body);
  if (id === req.user!.id && (b.role !== 'admin' || !b.active)) {
    throw new HttpError(400, 'Você não pode remover seu próprio acesso de administrador');
  }
  const dup = await get<{ id: number }>('SELECT id FROM users WHERE email = ? AND id != ?', [b.email, id]);
  if (dup) throw new HttpError(409, 'E-mail já cadastrado');
  // Valida tudo antes de gravar, para não salvar a edição pela metade.
  if (b.password && b.password.length < 6) throw new HttpError(400, 'A senha deve ter ao menos 6 caracteres');
  await run(
    `UPDATE users SET name = ?, email = ?, role = ?, active = ?, permissions = ?, document = ?, phone = ?,
       password_hash = COALESCE(?, password_hash) WHERE id = ?`,
    [
      b.name,
      b.email,
      b.role,
      b.active,
      JSON.stringify(b.modules),
      b.document.replace(/\D/g, '') || null,
      b.phone || null,
      b.password ? bcrypt.hashSync(b.password, 10) : null,
      id,
    ],
  );
  res.json(await adminUserView((await get<UserRow>('SELECT * FROM users WHERE id = ?', [id]))!));
});

adminRouter.delete('/users/:id', async (req, res) => {
  const id = idParam(req);
  if (id === req.user!.id) throw new HttpError(400, 'Você não pode excluir a si mesmo');
  await run('DELETE FROM users WHERE id = ?', [id]);
  res.status(204).end();
});

// Concede (ou ajusta) manualmente o período de acesso de um usuário.
adminRouter.post('/users/:id/access', async (req, res) => {
  const id = idParam(req);
  const b = z.object({ planId: z.number().int(), until: z.string().min(10) }).parse(req.body);
  if (!(await get('SELECT id FROM users WHERE id = ?', [id]))) throw new HttpError(404, 'Usuário não encontrado');
  if (!(await get('SELECT id FROM plans WHERE id = ?', [b.planId]))) throw new HttpError(404, 'Plano não encontrado');
  const untilDate = new Date(`${b.until.slice(0, 10)}T23:59:59.000Z`);
  if (Number.isNaN(untilDate.getTime())) throw new HttpError(400, 'Data inválida');
  const until = untilDate.toISOString();
  const sub = await getSubscription(id);
  if (sub) {
    await run(`UPDATE subscriptions SET plan_id = ?, status = 'active', current_period_end = ?, updated_at = now() WHERE id = ?`, [
      b.planId,
      until,
      sub.id,
    ]);
  } else {
    await run(`INSERT INTO subscriptions (user_id, plan_id, status, current_period_end) VALUES (?, ?, 'active', ?)`, [
      id,
      b.planId,
      until,
    ]);
  }
  res.json(await adminUserView((await get<UserRow>('SELECT * FROM users WHERE id = ?', [id]))!));
});

adminRouter.post('/users/:id/revoke', async (req, res) => {
  const id = idParam(req);
  // Cancela as cobranças em aberto antes, para que o pagamento de um boleto antigo não devolva o acesso.
  for (const inv of await all<Invoice>(
    `SELECT * FROM invoices WHERE user_id = ? AND applied = 0 AND status IN (${OPEN_STATUSES.map(() => '?').join(',')})`,
    [id, ...OPEN_STATUSES],
  )) {
    await cancelInvoice(inv);
  }
  await run(`UPDATE subscriptions SET status = 'canceled', current_period_end = ?, updated_at = now() WHERE user_id = ?`, [
    new Date(Date.now() - 365 * 86_400_000).toISOString(),
    id,
  ]);
  res.json(await adminUserView((await get<UserRow>('SELECT * FROM users WHERE id = ?', [id]))!));
});

// ---------------- Empresas de todos os clientes ----------------

type CompanyRow = { id: number; user_id: number; data: string; created_at: string; updated_at: string };

async function companyView(row: CompanyRow) {
  const owner = await get<{ name: string; email: string }>('SELECT name, email FROM users WHERE id = ?', [row.user_id]);
  return { ...serializeCompany(row), userId: row.user_id, userName: owner?.name ?? '', userEmail: owner?.email ?? '' };
}

adminRouter.get('/companies', async (_req, res) => {
  const rows = await all<CompanyRow & { user_name: string; user_email: string }>(
    `SELECT c.*, u.name AS user_name, u.email AS user_email
     FROM companies c JOIN users u ON u.id = c.user_id ORDER BY c.updated_at DESC`,
  );
  res.json(rows.map((r) => ({ ...serializeCompany(r), userId: r.user_id, userName: r.user_name, userEmail: r.user_email })));
});

adminRouter.put('/companies/:id', async (req, res) => {
  const id = idParam(req);
  const data = companyData.parse(req.body);
  const { changes } = await run('UPDATE companies SET data = ?, updated_at = now() WHERE id = ?', [JSON.stringify(data), id]);
  if (!changes) throw new HttpError(404, 'Empresa não encontrada');
  res.json(await companyView((await get<CompanyRow>('SELECT * FROM companies WHERE id = ?', [id]))!));
});

adminRouter.delete('/companies/:id', async (req, res) => {
  const id = idParam(req);
  const row = await get<CompanyRow>('SELECT * FROM companies WHERE id = ?', [id]);
  if (!row) throw new HttpError(404, 'Empresa não encontrada');
  await run('UPDATE users SET current_company_id = NULL WHERE current_company_id = ?', [id]);
  await run('DELETE FROM companies WHERE id = ?', [id]);
  res.status(204).end();
});

// ---------------- Planos ----------------

const planBody = z.object({
  name: z.string().trim().min(2, 'Informe o nome do plano'),
  description: z.string().trim().default(''),
  price_cents: z.number().int().min(500, 'A Cora exige valor mínimo de R$ 5,00'),
  interval_months: z.number().int().min(1).max(36),
  active: z.boolean().default(true),
  modules: moduleList.min(1, 'Selecione ao menos um módulo para o plano'),
});

const planView = (p: Plan) => ({ ...p, modules: planModules(p) });

adminRouter.get('/plans', async (_req, res) => {
  res.json(
    (
      await all<Plan>(
      `SELECT p.*, (SELECT COUNT(*) FROM subscriptions s WHERE s.plan_id = p.id AND s.current_period_end >= ?) AS subscribers
       FROM plans p ORDER BY p.price_cents`,
      [new Date().toISOString()],
    )).map(planView),
  );
});

adminRouter.post('/plans', async (req, res) => {
  const b = planBody.parse(req.body);
  const lastId = await insert(
    'INSERT INTO plans (name, description, price_cents, interval_months, active, modules) VALUES (?, ?, ?, ?, ?, ?)',
    [b.name, b.description, b.price_cents, b.interval_months, b.active, JSON.stringify(b.modules)],
  );
  res.status(201).json(planView((await get<Plan>('SELECT * FROM plans WHERE id = ?', [lastId]))!));
});

adminRouter.put('/plans/:id', async (req, res) => {
  const id = idParam(req);
  const b = planBody.parse(req.body);
  const { changes } = await run('UPDATE plans SET name = ?, description = ?, price_cents = ?, interval_months = ?, active = ?, modules = ? WHERE id = ?', [
    b.name,
    b.description,
    b.price_cents,
    b.interval_months,
    b.active,
    JSON.stringify(b.modules),
    id,
  ]);
  if (!changes) throw new HttpError(404, 'Plano não encontrado');
  res.json(planView((await get<Plan>('SELECT * FROM plans WHERE id = ?', [id]))!));
});

adminRouter.delete('/plans/:id', async (req, res) => {
  const id = idParam(req);
  const used = (await get<{ n: number }>(
    'SELECT (SELECT COUNT(*) FROM subscriptions WHERE plan_id = ?) + (SELECT COUNT(*) FROM invoices WHERE plan_id = ?) AS n',
    [id, id],
  ))!.n;
  if (used > 0) throw new HttpError(400, 'Plano em uso — desative-o em vez de excluir');
  await run('DELETE FROM plans WHERE id = ?', [id]);
  res.status(204).end();
});

// ---------------- Faturas ----------------

adminRouter.get('/invoices', async (req, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status : '';
  const userId = Number(req.query.userId);
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (status) {
    where.push('i.status = ?');
    params.push(status);
  }
  if (Number.isInteger(userId) && userId > 0) {
    where.push('i.user_id = ?');
    params.push(userId);
  }
  const rows = await all(
    `SELECT i.*, u.name AS user_name, u.email AS user_email, p.name AS plan_name
     FROM invoices i JOIN users u ON u.id = i.user_id LEFT JOIN plans p ON p.id = i.plan_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY i.id DESC LIMIT 500`,
    params,
  );
  res.json(rows);
});

async function findInvoice(id: number) {
  const inv = await get<Invoice>('SELECT * FROM invoices WHERE id = ?', [id]);
  if (!inv) throw new HttpError(404, 'Fatura não encontrada');
  return inv;
}

adminRouter.post('/invoices', async (req, res) => {
  const b = z.object({ userId: z.number().int(), planId: z.number().int() }).parse(req.body);
  res.status(201).json(await issueInvoice(b.userId, b.planId));
});

adminRouter.post('/invoices/:id/refresh', async (req, res) => {
  res.json(await syncInvoice(await findInvoice(idParam(req))));
});

adminRouter.post('/invoices/:id/cancel', async (req, res) => {
  await cancelInvoice(await findInvoice(idParam(req)));
  res.status(204).end();
});

// Baixa manual (ex.: pagamento recebido fora da Cora).
adminRouter.post('/invoices/:id/mark-paid', async (req, res) => {
  const inv = await findInvoice(idParam(req));
  if (inv.applied) throw new HttpError(400, 'Esta fatura já foi paga.');
  if (inv.status === 'CANCELLED' || inv.status === 'ERROR') {
    throw new HttpError(400, 'Fatura cancelada ou com erro não pode receber baixa manual.');
  }
  await run('UPDATE invoices SET manual = 1 WHERE id = ?', [inv.id]);
  await applyPayment(inv);
  res.json(await findInvoice(inv.id));
});

// Simula o pagamento no ambiente Stage da Cora (apenas testes).
adminRouter.post('/invoices/:id/stage-pay', async (req, res) => {
  const inv = await findInvoice(idParam(req));
  if (getCoraConfig().environment !== 'stage') throw new HttpError(400, 'Disponível apenas no ambiente Stage');
  if (!inv.cora_id) throw new HttpError(400, 'Fatura sem identificador Cora');
  await cora.payInvoiceStage(inv.cora_id);
  res.json(await syncInvoice(inv));
});

adminRouter.post('/billing/run', async (_req, res) => {
  await runBillingJobs();
  res.status(204).end();
});

// ---------------- Configurações gerais ----------------

adminRouter.get('/settings', async (_req, res) => {
  res.json({ ...getSettings(), modules: MODULE_IDS });
});

adminRouter.put('/settings', async (req, res) => {
  const b = z
    .object({
      allowSignup: z.boolean(),
      requireSubscription: z.boolean(),
      defaultModules: moduleList,
      dueDays: z.number().int().min(1).max(60),
      renewalLeadDays: z.number().int().min(0).max(60),
      graceDays: z.number().int().min(0).max(60),
      finePercent: z.number().min(0).max(100),
      interestPercent: z.number().min(0).max(100),
      paymentForms: z.array(z.enum(['BANK_SLIP', 'PIX'])).min(1, 'Selecione ao menos uma forma de pagamento'),
    })
    .parse(req.body);
  res.json({ ...(await saveSettings(b)), modules: MODULE_IDS });
});

// ---------------- Integração Cora ----------------

function certInfo(pem: string) {
  if (!pem) return null;
  try {
    const c = new X509Certificate(pem);
    return { subject: c.subject, validFrom: c.validFrom, validTo: c.validTo };
  } catch {
    return { subject: 'Certificado inválido', validFrom: '', validTo: '' };
  }
}

function coraView(cfg: CoraConfig, req: { protocol: string; get(h: string): string | undefined }) {
  const origin = env.publicUrl || `${req.protocol}://${req.get('host')}`;
  return {
    environment: cfg.environment,
    clientId: cfg.clientId,
    baseUrl: cfg.baseUrl ?? '',
    defaultBaseUrls: CORA_BASE_URLS,
    hasCertificate: Boolean(cfg.certificate),
    hasPrivateKey: Boolean(cfg.privateKey),
    certificate: certInfo(cfg.certificate),
    configured: isCoraConfigured(cfg),
    webhookUrl: cfg.webhookUrl || `${origin}/api/webhooks/cora/${cfg.webhookToken}`,
  };
}

adminRouter.get('/cora', async (req, res) => {
  res.json(coraView(getCoraConfig(), req));
});

adminRouter.put('/cora', async (req, res) => {
  const b = z
    .object({
      environment: z.enum(['stage', 'production']),
      clientId: z.string().trim(),
      certificate: z.string().optional(),
      privateKey: z.string().optional(),
      baseUrl: z.string().trim().optional().default(''),
      webhookUrl: z.string().trim().optional().default(''),
    })
    .parse(req.body);
  const patch: Partial<CoraConfig> = {
    environment: b.environment,
    clientId: b.clientId,
    baseUrl: b.baseUrl || undefined,
    webhookUrl: b.webhookUrl || undefined,
  };
  if (b.certificate?.trim()) {
    if (!b.certificate.includes('BEGIN CERTIFICATE')) throw new HttpError(400, 'Certificado deve estar no formato PEM');
    patch.certificate = b.certificate.trim();
  }
  if (b.privateKey?.trim()) {
    if (!b.privateKey.includes('PRIVATE KEY')) throw new HttpError(400, 'Chave privada deve estar no formato PEM');
    patch.privateKey = b.privateKey.trim();
  }
  await saveCoraConfig(patch);
  cora.resetToken();
  res.json(coraView(getCoraConfig(), req));
});

adminRouter.post('/cora/test', async (_req, res) => {
  try {
    const r = await cora.testConnection();
    res.json({ ok: true, message: `Autenticado com sucesso em ${r.baseUrl}` });
  } catch (e: any) {
    res.json({ ok: false, message: e?.message ?? String(e) });
  }
});

adminRouter.get('/cora/endpoints', async (_req, res) => {
  res.json(await cora.listEndpoints());
});

adminRouter.post('/cora/endpoints', async (req, res) => {
  const cfg = coraView(getCoraConfig(), req);
  if (!cfg.webhookUrl.startsWith('https://')) {
    throw new HttpError(400, 'A Cora só envia notificações para URLs HTTPS públicas. Defina PUBLIC_URL ou a URL do webhook.');
  }
  res.status(201).json(await cora.createEndpoint(cfg.webhookUrl, 'invoice', '*'));
});

adminRouter.delete('/cora/endpoints/:id', async (req, res) => {
  await cora.deleteEndpoint(String(req.params.id));
  res.status(204).end();
});

adminRouter.get('/cora/webhook-events', async (_req, res) => {
  res.json(await all('SELECT * FROM webhook_events ORDER BY id DESC LIMIT 50'));
});
