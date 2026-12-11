import express, { Request, Response, NextFunction } from "express";
import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';

dotenv.config();

const app = express();
app.set('trust proxy', 1);

app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false
}));
app.use(express.json({ limit: '2mb' }));

// --- SECURITY HELPERS (CSRF, SAFE URLS, STORAGE CLEANUP) ---
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function isSafeHttpUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') return true;
    if (parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function isSafeAttachmentValue(raw: string | null | undefined): boolean {
  if (raw === null || raw === undefined) return true;
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (!Array.isArray(parsed)) return false;
      return parsed.every((item) => typeof item === 'string' && isSafeHttpUrl(item));
    } catch {
      return false;
    }
  }
  return isSafeHttpUrl(trimmed);
}

export function extractStoragePathsFromValue(raw: string | string[] | null | undefined): string[] {
  if (!raw) return [];
  let urls: string[] = [];
  if (Array.isArray(raw)) {
    urls = raw.filter((u): u is string => typeof u === 'string');
  } else {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          urls = parsed.filter((u): u is string => typeof u === 'string');
        }
      } catch {
        urls = [];
      }
    } else {
      urls = [trimmed];
    }
  }

  const marker = '/storage/v1/object/public/attachments/';
  const paths: string[] = [];
  for (const url of urls) {
    const idx = url.indexOf(marker);
    if (idx === -1) continue;
    const rawPath = url.slice(idx + marker.length).split('?')[0];
    try {
      const decoded = decodeURIComponent(rawPath).replace(/^\/+/, '');
      if (decoded && !decoded.includes('..')) {
        paths.push(decoded);
      }
    } catch {
      // ignore malformed path
    }
  }
  return Array.from(new Set(paths));
}

export function isAllowedCsrfRequest(req: Pick<Request, 'method' | 'headers'>): boolean {
  const method = (req.method || 'GET').toUpperCase();
  if (!MUTATING_METHODS.has(method)) return true;

  // Requisições autenticadas via Bearer explícito não são vulneráveis a CSRF de cookie
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return true;
  }

  // Sem cookie de sessão não há autenticação baseada em cookie para explorar
  const cookieHeader = typeof req.headers.cookie === 'string' ? req.headers.cookie : '';
  if (!cookieHeader.includes(`${AUTH_COOKIE_NAME}=`)) {
    return true;
  }

  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();

  const matchesHost = (urlStr: string): boolean => {
    try {
      const u = new URL(urlStr);
      const originHost = u.host.toLowerCase();
      if (rawHost && originHost === rawHost) return true;
      const isLocalOrigin = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
      const isLocalHost = rawHost.startsWith('localhost') || rawHost.startsWith('127.0.0.1');
      return isLocalOrigin && isLocalHost;
    } catch {
      return false;
    }
  };

  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (origin) return matchesHost(origin);

  const referer = typeof req.headers.referer === 'string' ? req.headers.referer.trim() : '';
  if (referer) return matchesHost(referer);

  // Sem Origin/Referer (ex.: proxy strip): exige cabeçalho customizado impossível em form CSRF simples
  const xrw = typeof req.headers['x-requested-with'] === 'string' ? req.headers['x-requested-with'] : '';
  return xrw.toLowerCase() === 'xmlhttprequest';
}

app.use('/api', (req, res, next) => {
  if (!isAllowedCsrfRequest(req)) {
    return res.status(403).json({ error: 'Origem da requisição não autorizada (proteção CSRF).' });
  }
  return next();
});

const supabaseUrl = process.env.VITE_SUPABASE_URL || 'https://placeholder.supabase.co';
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || 'placeholder-key';
const supabase = createClient(supabaseUrl, supabaseKey);

// --- JWT CONFIGURATION ---
function resolveJwtSecret(): string {
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length >= 16) {
    return process.env.JWT_SECRET.trim();
  }
  const isProd = process.env.NODE_ENV === 'production' || process.env.VERCEL === '1';
  if (isProd) {
    throw new Error('[SECURITY] JWT_SECRET (mínimo 16 caracteres) é obrigatório em produção.');
  }
  const fallbackSeed = process.env.SUPABASE_SERVICE_ROLE_KEY || 'local-dev-only-seed';
  console.warn('[SECURITY] JWT_SECRET não definido no .env local. Usando chave temporária de desenvolvimento.');
  return crypto.createHash('sha256').update(`churchfinance-jwt-dev:${fallbackSeed}`).digest('hex');
}

function getBrazilTodayIso(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
}

const JWT_SECRET = resolveJwtSecret();
const JWT_EXPIRES_IN = '12h';

interface AuthUser {
  id: string;
  email: string;
  full_name: string;
  role: 'admin' | 'treasurer' | 'viewer';
  is_active: boolean;
}

interface AuthenticatedRequest extends Request {
  authUser?: AuthUser;
}

interface JwtPayload {
  sub: string;
  email: string;
  role: string;
  full_name?: string;
}

function signAuthToken(user: { id: string; email: string; role: string; full_name?: string }): string {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role,
      full_name: user.full_name || ''
    },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN }
  );
}

const AUTH_COOKIE_NAME = 'church_auth';
const IS_PROD_ENV = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);

function setAuthCookie(res: Response, token: string) {
  const parts = [
    `${AUTH_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${12 * 60 * 60}`,
    ...(IS_PROD_ENV ? ['Secure'] : [])
  ];
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearAuthCookie(res: Response) {
  const parts = [
    `${AUTH_COOKIE_NAME}=`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    'Max-Age=0',
    ...(IS_PROD_ENV ? ['Secure'] : [])
  ];
  res.setHeader('Set-Cookie', parts.join('; '));
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }

  const cookieHeader = req.headers.cookie;
  if (typeof cookieHeader === 'string') {
    const cookies = cookieHeader.split(';');
    for (const part of cookies) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const name = part.slice(0, idx).trim();
      if (name === AUTH_COOKIE_NAME) {
        const val = decodeURIComponent(part.slice(idx + 1).trim());
        if (val) return val;
      }
    }
  }

  return null;
}

function sanitizeUser<T extends Record<string, any>>(user: T | null): Omit<T, 'password_hash'> | null {
  if (!user) return null;
  const { password_hash, ...safe } = user;
  return safe;
}

const SAFE_USER_SELECT = 'id, email, full_name, role, is_active, created_at';

// --- AUDIT LOG HELPER ---
async function logAction(user_email: string | null, action: string, details: string) {
  try {
    const { error } = await supabase.from('audit_logs').insert([{
      user_email: user_email || 'sistema',
      action,
      details,
      created_at: new Date().toISOString()
    }]);
    if (error) {
      console.error('Supabase audit log insert error:', error.message || error);
    }
  } catch (error) {
    console.error('Audit log error:', error);
  }
}

// --- AUTH & RBAC MIDDLEWARES (FAIL-CLOSED) ---
async function resolveAuthUserFromRequest(req: Request): Promise<AuthUser | null> {
  const token = extractBearerToken(req);
  if (!token) return null;

  try {
    const decoded = jwt.verify(token, JWT_SECRET) as JwtPayload;
    if (!decoded?.sub && !decoded?.email) return null;

    const query = decoded.sub
      ? supabase.from('users').select(SAFE_USER_SELECT).eq('id', decoded.sub).maybeSingle()
      : supabase.from('users').select(SAFE_USER_SELECT).ilike('email', decoded.email).maybeSingle();

    const { data: dbUser, error } = await query;
    if (error || !dbUser) return null;
    if (dbUser.is_active === false) return null;

    const normalizedRole =
      dbUser.role === 'admin' || dbUser.role === 'treasurer' || dbUser.role === 'viewer'
        ? dbUser.role
        : 'viewer';

    return {
      id: dbUser.id,
      email: dbUser.email,
      full_name: dbUser.full_name || dbUser.email,
      role: normalizedRole,
      is_active: dbUser.is_active !== false
    };
  } catch {
    return null;
  }
}

async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const authUser = await resolveAuthUserFromRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Sessão expirada ou não autenticada. Faça login novamente.' });
    }
    req.authUser = authUser;
    return next();
  } catch {
    return res.status(401).json({ error: 'Falha ao validar autenticação.' });
  }
}

function requireRole(...allowedRoles: Array<'admin' | 'treasurer' | 'viewer'>) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const user = req.authUser;
    if (!user) {
      return res.status(401).json({ error: 'Autenticação obrigatória.' });
    }
    if (!allowedRoles.includes(user.role)) {
      await logAction(
        user.email,
        'Tentativa de Alteração Bloqueada',
        `Usuário "${user.full_name}" [Perfil: ${user.role}] tentou executar ${req.method} ${req.path} sem permissão`
      );
      return res.status(403).json({
        error: 'Acesso negado: seu perfil não possui permissão para esta operação.'
      });
    }
    return next();
  };
}

// --- RATE LIMITERS ---
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  validate: false,
  message: { error: 'Muitas tentativas de login. Aguarde alguns minutos e tente novamente.' }
});

// --- VALIDATION SCHEMAS (ZOD) ---
const loginSchema = z.object({
  email: z.string().trim().min(3, 'Email inválido'),
  password: z.string().min(1, 'Senha obrigatória')
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Informe a senha atual'),
  newPassword: z.string().min(6, 'A nova senha deve ter pelo menos 6 caracteres')
});

async function cleanupStoragePaths(paths: string[]) {
  if (!paths.length) return;
  try {
    const { error } = await supabase.storage.from('attachments').remove(paths);
    if (error) {
      console.warn('Storage orphan cleanup warning:', error.message || error);
    }
  } catch (err) {
    console.warn('Storage orphan cleanup exception:', err);
  }
}

const safeAttachmentUrlSchema = z
  .string()
  .optional()
  .nullable()
  .refine((val) => isSafeAttachmentValue(val), {
    message: 'URL de anexo inválida. Utilize apenas endereços https:// válidos.'
  });

const safeSingleUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine((val) => isSafeHttpUrl(val), {
    message: 'URL inválida. Utilize apenas endereços https:// válidos.'
  });

const transactionCreateSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida (use YYYY-MM-DD)'),
  time: z.string().optional().nullable(),
  description: z.string().trim().min(1, 'Descrição obrigatória').max(500),
  amount: z.coerce.number().positive('Valor deve ser maior que zero'),
  type: z.enum(['income', 'expense']),
  category_id: z.string().trim().min(1, 'Categoria obrigatória'),
  account: z.enum(['Corrente', 'Poupança']).optional().default('Corrente'),
  observation: z.string().max(1000).optional().nullable(),
  attachment_url: safeAttachmentUrlSchema,
  status: z.enum(['pending', 'completed']).optional(),
  organization_id: z.string().optional().nullable()
});

const transactionUpdateSchema = transactionCreateSchema.partial();

const categoryCreateSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1, 'Nome da categoria obrigatório').max(200),
  type: z.enum(['income', 'expense']),
  parent_id: z.string().optional().nullable(),
  organization_id: z.string().optional().nullable()
});

const categoryUpdateSchema = categoryCreateSchema.partial();

const userCreateSchema = z.object({
  full_name: z.string().trim().min(2, 'Nome obrigatório').max(150),
  email: z.string().trim().email('Email inválido'),
  password: z.string().min(6, 'Senha deve ter pelo menos 6 caracteres'),
  role: z.enum(['admin', 'treasurer', 'viewer']).optional().default('viewer'),
  is_active: z.boolean().optional().default(true)
});

const userUpdateSchema = z.object({
  full_name: z.string().trim().min(2).max(150).optional(),
  email: z.string().trim().email('Email inválido').optional(),
  password: z.string().min(6, 'Senha deve ter pelo menos 6 caracteres').optional().or(z.literal('')),
  role: z.enum(['admin', 'treasurer', 'viewer']).optional(),
  is_active: z.boolean().optional()
});

function getValidationError(error: z.ZodError): string {
  return error.issues[0]?.message || 'Dados inválidos enviados na requisição.';
}

// --- PUBLIC ROUTES ---

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", backend: "supabase", project: "Supabase Cloud" });
});

app.get("/api/cron/keep-alive", async (req, res) => {
  try {
    const cronSecret = process.env.CRON_SECRET;
    if (IS_PROD_ENV && !cronSecret) {
      return res.status(503).json({ error: "CRON_SECRET não configurado em produção." });
    }
    if (cronSecret && req.headers.authorization !== `Bearer ${cronSecret}`) {
      return res.status(401).json({ error: "Não autorizado" });
    }

    const startedAt = Date.now();
    const { data, error } = await supabase
      .from('settings')
      .select('key')
      .limit(1);

    if (error) throw error;

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json({
      status: "ok",
      database: "active",
      rows_checked: data?.length ?? 0,
      latency_ms: Date.now() - startedAt,
      checked_at: new Date().toISOString()
    });
  } catch (error: any) {
    console.error('Supabase keep-alive error:', error);
    res.status(500).json({ status: "error", error: "Falha ao consultar o banco de dados" });
  }
});

// --- AUTH ROUTES ---

app.post("/api/auth/login", loginLimiter, async (req, res) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: getValidationError(parsed.error) });
    }

    const normalizedEmail = parsed.data.email.toLowerCase().trim();
    const { password } = parsed.data;

    const { data: users, error } = await supabase
      .from('users')
      .select('*')
      .ilike('email', normalizedEmail);

    const user = users && users.length > 0 ? users[0] : null;

    if (error || !user) {
      await logAction(
        normalizedEmail || 'desconhecido',
        'Tentativa de Login Falhou',
        `Tentativa de acesso com email não cadastrado: "${normalizedEmail}"`
      );
      return res.status(401).json({ error: "Email ou senha inválidos" });
    }

    if (user.is_active === false) {
      await logAction(
        user.email,
        'Acesso Bloqueado',
        `Usuário inativo tentou acessar o sistema: "${user.full_name || user.email}"`
      );
      return res.status(403).json({ error: "Sua conta está desativada. Contate o administrador." });
    }

    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch) {
      await logAction(
        user.email,
        'Tentativa de Login Falhou',
        `Senha incorreta informada para o usuário "${user.full_name || user.email}"`
      );
      return res.status(401).json({ error: "Email ou senha inválidos" });
    }

    await logAction(
      user.email,
      'Acesso ao Sistema (Login)',
      `Usuário "${user.full_name || user.email}" acessou o sistema com sucesso [Perfil: ${user.role || 'viewer'}]`
    );

    const safeUser = sanitizeUser(user);
    const token = signAuthToken(user);
    setAuthCookie(res, token);

    res.json({ success: true, user: safeUser });
  } catch (error: any) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Erro interno ao autenticar.' });
  }
});

app.get("/api/auth/me", requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ success: true, user: req.authUser });
});

app.post("/api/auth/logout", async (req: Request, res) => {
  try {
    const user = await resolveAuthUserFromRequest(req);
    clearAuthCookie(res);
    if (user) {
      await logAction(
        user.email,
        'Saída do Sistema (Logout)',
        `Usuário "${user.full_name}" encerrou a sessão no sistema`
      );
    }
    res.json({ success: true });
  } catch (error: any) {
    console.error('Logout error:', error);
    res.status(500).json({ error: 'Erro ao registrar logout.' });
  }
});

app.post("/api/auth/change-password", requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: getValidationError(parsed.error) });
    }

    const authUser = req.authUser!;
    const { currentPassword, newPassword } = parsed.data;

    const { data: user, error: fetchError } = await supabase
      .from('users')
      .select('id, email, full_name, password_hash')
      .eq('id', authUser.id)
      .single();

    if (fetchError || !user) {
      return res.status(404).json({ error: 'Usuário não encontrado.' });
    }

    const isMatch = await bcrypt.compare(currentPassword, user.password_hash);
    if (!isMatch) {
      return res.status(400).json({ error: 'Senha atual incorreta.' });
    }

    const salt = await bcrypt.genSalt(10);
    const password_hash = await bcrypt.hash(newPassword, salt);

    const { error: updateError } = await supabase
      .from('users')
      .update({ password_hash })
      .eq('id', authUser.id);

    if (updateError) throw updateError;

    await logAction(
      authUser.email,
      'Alterou Própria Senha',
      `Usuário "${authUser.full_name}" atualizou a própria senha de acesso`
    );

    res.json({ success: true });
  } catch (error: any) {
    console.error('Change password error:', error);
    res.status(500).json({ error: 'Erro ao alterar senha.' });
  }
});

// Auto-cadastro desabilitado após o bootstrap inicial do primeiro administrador
app.post("/api/auth/signup", loginLimiter, async (req, res) => {
  try {
    const { count, error: countError } = await supabase
      .from('users')
      .select('id', { count: 'exact', head: true });

    if (countError) throw countError;

    if ((count ?? 0) > 0) {
      return res.status(403).json({
        error: 'Auto-cadastro desabilitado. Solicite seu acesso a um Administrador do sistema.'
      });
    }

    const parsed = userCreateSchema.safeParse({ ...req.body, role: 'admin', is_active: true });
    if (!parsed.success) {
      return res.status(400).json({ error: getValidationError(parsed.error) });
    }

    const { full_name, email, password } = parsed.data;
    const salt = await bcrypt.genSalt(10);
    const password_hash = await bcrypt.hash(password, salt);

    const { data, error } = await supabase
      .from('users')
      .insert([{
        id: crypto.randomUUID(),
        full_name,
        email: email.toLowerCase().trim(),
        password_hash,
        role: 'admin',
        is_active: true,
        created_at: new Date().toISOString()
      }])
      .select(SAFE_USER_SELECT)
      .single();

    if (error) throw error;

    await logAction(
      data.email,
      'Cadastro Inicial (Bootstrap)',
      `Primeiro administrador cadastrado no sistema: "${data.full_name}"`
    );

    const token = signAuthToken(data);
    setAuthCookie(res, token);
    res.json({ success: true, token, user: data });
  } catch (error: any) {
    console.error('Signup error:', error);
    res.status(500).json({ error: 'Erro ao criar conta.' });
  }
});

// --- TRANSACTIONS ROUTES ---

app.get("/api/transactions", requireAuth, async (req, res) => {
  try {
    const startDate = typeof req.query.startDate === 'string' ? req.query.startDate.trim() : '';
    const endDate = typeof req.query.endDate === 'string' ? req.query.endDate.trim() : '';
    const account = typeof req.query.account === 'string' ? req.query.account.trim() : '';
    const type = typeof req.query.type === 'string' ? req.query.type.trim() : '';

    // Paginação em lotes de 1.000 linhas para superar o limite padrão do PostgREST
    const PAGE_SIZE = 1000;
    const allTransactions: any[] = [];
    let from = 0;

    while (true) {
      let query = supabase
        .from('transactions')
        .select('*, category:categories(*)')
        .order('date', { ascending: false })
        .order('id', { ascending: true })
        .range(from, from + PAGE_SIZE - 1);

      if (startDate) query = query.gte('date', startDate);
      if (endDate) query = query.lte('date', endDate);
      if (account && account !== 'all') query = query.eq('account', account);
      if (type === 'income' || type === 'expense') query = query.eq('type', type);

      const { data: batch, error } = await query;
      if (error) throw error;

      if (!batch || batch.length === 0) break;
      allTransactions.push(...batch);
      if (batch.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }

    res.json(allTransactions);
  } catch (error: any) {
    console.error('Get transactions error:', error);
    res.status(500).json({ error: 'Erro ao buscar transações.' });
  }
});

app.post("/api/transactions", requireAuth, requireRole('admin', 'treasurer'), async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = transactionCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: getValidationError(parsed.error) });
    }

    const authUser = req.authUser!;
    const v = parsed.data;
    const insertPayload: Record<string, any> = {
      id: crypto.randomUUID(),
      date: v.date,
      time: v.time ?? null,
      description: v.description,
      amount: v.amount,
      type: v.type,
      category_id: v.category_id,
      account: v.account,
      observation: v.observation ?? null,
      attachment_url: v.attachment_url ?? null,
      user_id: authUser.id
    };
    if (v.status) insertPayload.status = v.status;
    if (v.organization_id) insertPayload.organization_id = v.organization_id;

    const { data, error } = await supabase
      .from('transactions')
      .insert([insertPayload])
      .select()
      .single();
    if (error) throw error;

    await logAction(
      authUser.email,
      'Criou Lançamento',
      `Por "${authUser.full_name}": Desc: ${v.description}, Valor: ${v.amount}, Tipo: ${v.type}`
    );

    res.json({ success: true, id: data.id, transaction: data });
  } catch (error: any) {
    console.error('Create transaction error:', error);
    res.status(500).json({ error: 'Erro ao criar lançamento.' });
  }
});

const batchTransactionsSchema = z.object({
  items: z.array(transactionCreateSchema).min(1, 'Envie ao menos 1 lançamento').max(300, 'Máximo de 300 lançamentos por importação'),
  sourceLabel: z.string().trim().max(120).optional()
});

app.post("/api/transactions/batch", requireAuth, requireRole('admin', 'treasurer'), async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = batchTransactionsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: getValidationError(parsed.error) });
    }

    const authUser = req.authUser!;
    const rows = parsed.data.items.map((v) => {
      const row: Record<string, any> = {
        id: crypto.randomUUID(),
        date: v.date,
        time: v.time ?? null,
        description: v.description,
        amount: v.amount,
        type: v.type,
        category_id: v.category_id,
        account: v.account,
        observation: v.observation ?? null,
        attachment_url: v.attachment_url ?? null,
        user_id: authUser.id,
        status: v.status || 'completed'
      };
      if (v.organization_id) row.organization_id = v.organization_id;
      return row;
    });

    const { data, error } = await supabase
      .from('transactions')
      .insert(rows)
      .select();
    if (error) throw error;

    const totalCount = data?.length || rows.length;
    const incomeCount = rows.filter((r) => r.type === 'income').length;
    const expenseCount = rows.filter((r) => r.type === 'expense').length;
    const sourceInfo = parsed.data.sourceLabel ? ` (${parsed.data.sourceLabel})` : '';

    await logAction(
      authUser.email,
      'Importou Extrato Bancário',
      `Por "${authUser.full_name}": ${totalCount} lançamentos (${incomeCount} entradas, ${expenseCount} saídas)${sourceInfo}`
    );

    res.json({ success: true, count: totalCount, transactions: data || rows });
  } catch (error: any) {
    console.error('Batch create transactions error:', error);
    res.status(500).json({ error: 'Erro ao importar lançamentos em lote.' });
  }
});

async function handleUpdateTransaction(req: AuthenticatedRequest, res: Response, actionName: string) {
  try {
    const { id } = req.params;
    const parsed = transactionUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: getValidationError(parsed.error) });
    }

    const v = parsed.data;
    const updatePayload: Record<string, any> = {};
    if (v.date !== undefined) updatePayload.date = v.date;
    if (v.time !== undefined) updatePayload.time = v.time;
    if (v.description !== undefined) updatePayload.description = v.description;
    if (v.amount !== undefined) updatePayload.amount = v.amount;
    if (v.type !== undefined) updatePayload.type = v.type;
    if (v.category_id !== undefined) updatePayload.category_id = v.category_id;
    if (v.account !== undefined) updatePayload.account = v.account;
    if (v.observation !== undefined) updatePayload.observation = v.observation;
    if (v.attachment_url !== undefined) updatePayload.attachment_url = v.attachment_url;
    if (v.status !== undefined) updatePayload.status = v.status;

    if (Object.keys(updatePayload).length === 0) {
      return res.status(400).json({ error: 'Nenhum campo válido informado para atualização.' });
    }

    let previousAttachmentUrl: string | null = null;
    if (v.attachment_url !== undefined) {
      const { data: prevTx } = await supabase
        .from('transactions')
        .select('attachment_url')
        .eq('id', id)
        .maybeSingle();
      previousAttachmentUrl = prevTx?.attachment_url ?? null;
    }

    const { data, error } = await supabase
      .from('transactions')
      .update(updatePayload)
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;

    if (v.attachment_url !== undefined && previousAttachmentUrl) {
      const prevPaths = extractStoragePathsFromValue(previousAttachmentUrl);
      const nextPaths = new Set(extractStoragePathsFromValue(updatePayload.attachment_url));
      const removedPaths = prevPaths.filter((p) => !nextPaths.has(p));
      if (removedPaths.length > 0) {
        const { data: linkedOffering } = await supabase
          .from('worship_offerings')
          .select('id')
          .eq('transaction_id', id)
          .maybeSingle();
        if (!linkedOffering) {
          await cleanupStoragePaths(removedPaths);
        }
      }
    }

    const authUser = req.authUser!;
    await logAction(
      authUser.email,
      actionName,
      `Por "${authUser.full_name}": ID: ${id}, Desc: ${updatePayload.description || updatePayload.status || 'Alteração de dados'}${updatePayload.amount !== undefined ? `, Valor: ${updatePayload.amount}` : ''}`
    );

    res.json({ success: true, transaction: data });
  } catch (error: any) {
    console.error('Update transaction error:', error);
    res.status(500).json({ error: 'Erro ao atualizar lançamento.' });
  }
}

app.put("/api/transactions/:id", requireAuth, requireRole('admin', 'treasurer'), (req, res) =>
  handleUpdateTransaction(req as AuthenticatedRequest, res, 'Atualizou Lançamento')
);

app.patch("/api/transactions/:id", requireAuth, requireRole('admin', 'treasurer'), (req, res) =>
  handleUpdateTransaction(req as AuthenticatedRequest, res, 'Patch Lançamento')
);

app.delete("/api/transactions/:id", requireAuth, requireRole('admin', 'treasurer'), async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const authUser = req.authUser!;

    const { data: existingTx } = await supabase
      .from('transactions')
      .select('attachment_url')
      .eq('id', id)
      .maybeSingle();

    const { data: linkedOffering } = await supabase
      .from('worship_offerings')
      .select('id')
      .eq('transaction_id', id)
      .maybeSingle();

    const { error } = await supabase
      .from('transactions')
      .delete()
      .eq('id', id);
    if (error) throw error;

    if (existingTx?.attachment_url && !linkedOffering) {
      await cleanupStoragePaths(extractStoragePathsFromValue(existingTx.attachment_url));
    }

    await logAction(
      authUser.email,
      'Excluiu Lançamento',
      `Por "${authUser.full_name}": ID: ${id}`
    );

    res.json({ success: true });
  } catch (error: any) {
    console.error('Delete transaction error:', error);
    res.status(500).json({ error: 'Erro ao excluir lançamento.' });
  }
});

// --- AUDIT LOGS ROUTES ---

app.get("/api/audit-logs", requireAuth, requireRole('admin'), async (_req, res) => {
  try {
    const { data: logs, error } = await supabase
      .from('audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(300);
    if (error) throw error;
    res.json(logs);
  } catch (error: any) {
    console.error('Get audit logs error:', error);
    res.status(500).json({ error: 'Erro ao buscar logs de auditoria.' });
  }
});

// --- CATEGORIES ROUTES ---

app.get("/api/categories", requireAuth, async (_req, res) => {
  try {
    const { data: categories, error } = await supabase
      .from('categories')
      .select('*')
      .order('name', { ascending: true });
    if (error) throw error;
    res.json(categories);
  } catch (error: any) {
    console.error('Get categories error:', error);
    res.status(500).json({ error: 'Erro ao buscar categorias.' });
  }
});

app.post("/api/categories", requireAuth, requireRole('admin', 'treasurer'), async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = categoryCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: getValidationError(parsed.error) });
    }

    const v = parsed.data;
    const categoryData: Record<string, any> = {
      id: v.id || crypto.randomUUID(),
      name: v.name,
      type: v.type,
      parent_id: v.parent_id ? v.parent_id : null
    };
    if (v.organization_id) categoryData.organization_id = v.organization_id;

    const { data, error } = await supabase
      .from('categories')
      .insert([categoryData])
      .select()
      .single();

    if (error) throw error;

    const authUser = req.authUser!;
    await logAction(
      authUser.email,
      'Criou Categoria',
      `Por "${authUser.full_name}": Nome: ${categoryData.name}, Tipo: ${categoryData.type}`
    );

    res.json({ success: true, id: data.id, category: data });
  } catch (error: any) {
    console.error('Create category error:', error);
    res.status(500).json({ error: 'Erro ao criar categoria.' });
  }
});

app.put("/api/categories/:id", requireAuth, requireRole('admin', 'treasurer'), async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const parsed = categoryUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: getValidationError(parsed.error) });
    }

    const v = parsed.data;
    const updateData: Record<string, any> = {};
    if (v.name !== undefined) updateData.name = v.name;
    if (v.type !== undefined) updateData.type = v.type;
    if (v.parent_id !== undefined) {
      const nextParent = v.parent_id ? v.parent_id : null;
      if (nextParent === id) {
        return res.status(400).json({ error: 'Uma categoria não pode ser subcategoria de si mesma.' });
      }
      if (nextParent) {
        const { data: allCats } = await supabase.from('categories').select('id, parent_id');
        const parentMap = new Map((allCats || []).map((c: any) => [c.id, c.parent_id]));
        let cursor: string | null | undefined = nextParent;
        const visited = new Set<string>([id]);
        while (cursor) {
          if (visited.has(cursor)) {
            return res.status(400).json({ error: 'Hierarquia inválida: esta alteração cria um ciclo entre categorias.' });
          }
          visited.add(cursor);
          cursor = parentMap.get(cursor);
        }
      }
      updateData.parent_id = nextParent;
    }

    const { data, error } = await supabase
      .from('categories')
      .update(updateData)
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;

    const authUser = req.authUser!;
    await logAction(
      authUser.email,
      'Atualizou Categoria',
      `Por "${authUser.full_name}": ID: ${id}, Nome: ${updateData.name || data.name}`
    );

    res.json({ success: true, category: data });
  } catch (error: any) {
    console.error('Update category error:', error);
    res.status(500).json({ error: 'Erro ao atualizar categoria.' });
  }
});

app.delete("/api/categories/:id", requireAuth, requireRole('admin', 'treasurer'), async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;

    const [{ count: txCount, error: txCountErr }, { count: childCount, error: childCountErr }] = await Promise.all([
      supabase.from('transactions').select('id', { count: 'exact', head: true }).eq('category_id', id),
      supabase.from('categories').select('id', { count: 'exact', head: true }).eq('parent_id', id)
    ]);
    if (txCountErr) throw txCountErr;
    if (childCountErr) throw childCountErr;

    if ((childCount || 0) > 0) {
      return res.status(409).json({
        error: `Não é possível excluir: esta categoria possui ${childCount} subcategoria(s) vinculada(s). Remova ou mova as subcategorias primeiro.`
      });
    }
    if ((txCount || 0) > 0) {
      return res.status(409).json({
        error: `Não é possível excluir: existem ${txCount} lançamento(s) vinculado(s) a esta categoria.`
      });
    }

    const { error } = await supabase
      .from('categories')
      .delete()
      .eq('id', id);

    if (error) throw error;

    const authUser = req.authUser!;
    await logAction(
      authUser.email,
      'Excluiu Categoria',
      `Por "${authUser.full_name}": ID: ${id}`
    );

    res.json({ success: true });
  } catch (error: any) {
    console.error('Delete category error:', error);
    res.status(500).json({ error: 'Erro ao excluir categoria.' });
  }
});

app.post("/api/reset-categories", requireAuth, requireRole('admin'), async (req: AuthenticatedRequest, res) => {
  try {
    const { error } = await supabase
      .from('categories')
      .delete()
      .not('id', 'is', null);

    if (error) throw error;

    const authUser = req.authUser!;
    await logAction(
      authUser.email,
      'Resetou Categorias',
      `Por "${authUser.full_name}": Todas as categorias foram excluídas`
    );

    res.json({ success: true });
  } catch (error: any) {
    console.error('Reset categories error:', error);
    res.status(500).json({ error: 'Erro ao resetar categorias.' });
  }
});

// --- USERS ROUTES (ADMIN ONLY) ---

app.get("/api/users", requireAuth, requireRole('admin'), async (_req, res) => {
  try {
    const { data: users, error } = await supabase
      .from('users')
      .select(SAFE_USER_SELECT);
    if (error) throw error;
    res.json(users);
  } catch (error: any) {
    console.error('Get users error:', error);
    res.status(500).json({ error: 'Erro ao buscar usuários.' });
  }
});

app.post("/api/users", requireAuth, requireRole('admin'), async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = userCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: getValidationError(parsed.error) });
    }

    const { full_name, email, password, role, is_active } = parsed.data;
    const salt = await bcrypt.genSalt(10);
    const password_hash = await bcrypt.hash(password, salt);

    const { data, error } = await supabase
      .from('users')
      .insert([{
        id: crypto.randomUUID(),
        full_name,
        email: email.toLowerCase().trim(),
        password_hash,
        role,
        is_active,
        created_at: new Date().toISOString()
      }])
      .select(SAFE_USER_SELECT)
      .single();

    if (error) throw error;

    const authUser = req.authUser!;
    await logAction(
      authUser.email,
      'Criou Usuário',
      `Por "${authUser.full_name}": Novo usuário "${data.full_name}" (${data.email}) [Perfil: ${data.role}]`
    );

    res.json({ success: true, id: data.id, user: data });
  } catch (error: any) {
    console.error('Create user error:', error);
    res.status(500).json({ error: 'Erro ao criar usuário.' });
  }
});

async function handleUpdateUser(req: AuthenticatedRequest, res: Response) {
  try {
    const { id } = req.params;
    const parsed = userUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: getValidationError(parsed.error) });
    }

    const authUser = req.authUser!;
    const { is_active, role, full_name, email, password } = parsed.data;

    if (id === authUser.id && (is_active === false || (role && role !== 'admin'))) {
      return res.status(400).json({ error: 'Você não pode desativar ou remover seu próprio perfil de administrador.' });
    }

    const updates: Record<string, any> = {};
    if (is_active !== undefined) updates.is_active = is_active;
    if (role !== undefined) updates.role = role;
    if (full_name !== undefined) updates.full_name = full_name;
    if (email !== undefined) updates.email = email.toLowerCase().trim();

    if (password && password.trim() !== '') {
      const salt = await bcrypt.genSalt(10);
      updates.password_hash = await bcrypt.hash(password, salt);
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'Nenhum campo válido informado para atualização.' });
    }

    const { data, error } = await supabase
      .from('users')
      .update(updates)
      .eq('id', id)
      .select(SAFE_USER_SELECT)
      .single();

    if (error) throw error;

    await logAction(
      authUser.email,
      'Atualizou Usuário',
      `Por "${authUser.full_name}": Usuário "${data.full_name}" (${data.email}) [Perfil: ${data.role}, Ativo: ${data.is_active}]`
    );

    res.json({ success: true, user: data });
  } catch (error: any) {
    console.error('Update user error:', error);
    res.status(500).json({ error: 'Erro ao atualizar usuário.' });
  }
}

app.put("/api/users/:id", requireAuth, requireRole('admin'), (req, res) =>
  handleUpdateUser(req as AuthenticatedRequest, res)
);

app.patch("/api/users/:id", requireAuth, requireRole('admin'), (req, res) =>
  handleUpdateUser(req as AuthenticatedRequest, res)
);

app.delete("/api/users/:id", requireAuth, requireRole('admin'), async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const authUser = req.authUser!;

    if (id === authUser.id) {
      return res.status(400).json({ error: 'Você não pode excluir sua própria conta.' });
    }

    const { error } = await supabase
      .from('users')
      .delete()
      .eq('id', id);

    if (error) throw error;

    await logAction(
      authUser.email,
      'Excluiu Usuário',
      `Por "${authUser.full_name}": ID excluído: ${id}`
    );

    res.json({ success: true });
  } catch (error: any) {
    console.error('Delete user error:', error);
    res.status(500).json({ error: 'Erro ao excluir usuário.' });
  }
});

// --- SETTINGS ROUTES ---

const PUBLIC_BRANDING_KEYS = new Set(['app_name', 'app_logo', 'fiscal_year_start']);
const TREASURER_ALLOWED_SETTINGS_KEYS = new Set([
  'reconciliations_data',
  'historical_totals',
  'comparative_deductions'
]);

app.get("/api/settings", async (req, res) => {
  try {
    const authUser = await resolveAuthUserFromRequest(req);
    const { data: settings, error } = await supabase
      .from('settings')
      .select('*');
    if (error) throw error;

    const settingsObj = (settings || []).reduce((acc: Record<string, any>, curr: any) => {
      if (!authUser && !PUBLIC_BRANDING_KEYS.has(curr.key)) {
        return acc;
      }
      acc[curr.key] = curr.value;
      return acc;
    }, {});

    if (authUser) {
      const [reconMap, histMap, dedMap] = await Promise.all([
        fetchReconciliationsMap().catch(() => null),
        fetchHistoricalTotalsMap().catch(() => null),
        fetchDeductionsMap().catch(() => null),
      ]);
      if (reconMap) settingsObj.reconciliations_data = JSON.stringify(reconMap);
      if (histMap) settingsObj.historical_totals = JSON.stringify(histMap);
      if (dedMap) settingsObj.comparative_deductions = JSON.stringify(dedMap);
    }

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.json(settingsObj);
  } catch (error: any) {
    console.error('Get settings error:', error);
    res.json({});
  }
});

app.post("/api/settings", requireAuth, requireRole('admin', 'treasurer'), async (req: AuthenticatedRequest, res) => {
  try {
    const settings = req.body;
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
      return res.status(400).json({ error: 'Payload de configurações inválido.' });
    }

    const authUser = req.authUser!;
    const keys = Object.keys(settings);
    if (keys.length === 0) {
      return res.status(400).json({ error: 'Nenhuma configuração informada.' });
    }

    const ADMIN_ALLOWED_SETTINGS_KEYS = new Set([
      'app_name',
      'app_logo',
      'church_cnpj',
      'church_address',
      'church_phone',
      'church_email',
      'fiscal_year_start',
      'reconciliations_data',
      'historical_totals',
      'comparative_deductions'
    ]);

    const invalidKeys = keys.filter(k => !ADMIN_ALLOWED_SETTINGS_KEYS.has(k));
    if (invalidKeys.length > 0) {
      return res.status(400).json({
        error: `Chave(s) de configuração não permitida(s): ${invalidKeys.join(', ')}`
      });
    }

    if (authUser.role !== 'admin') {
      const forbiddenKeys = keys.filter(k => !TREASURER_ALLOWED_SETTINGS_KEYS.has(k));
      if (forbiddenKeys.length > 0) {
        await logAction(
          authUser.email,
          'Tentativa de Alteração Bloqueada',
          `Usuário "${authUser.full_name}" [Perfil: ${authUser.role}] tentou alterar configurações restritas: [${forbiddenKeys.join(', ')}]`
        );
        return res.status(403).json({
          error: 'Apenas administradores podem alterar configurações institucionais da igreja.'
        });
      }
    }

    const entries = Object.entries(settings).map(([key, value]) => ({ key, value }));

    for (const entry of entries) {
      const { error } = await supabase
        .from('settings')
        .upsert(entry, { onConflict: 'key' });
      if (error) throw error;
    }

    await logAction(
      authUser.email,
      'Atualizou Configurações',
      `Por "${authUser.full_name}": chaves atualizadas: [${keys.join(', ')}]`
    );

    res.json({ success: true });
  } catch (error: any) {
    console.error('Update settings error:', error);
    res.status(500).json({ error: 'Erro ao atualizar configurações.' });
  }
});

// --- RELATIONAL OPERATIONAL ENDPOINTS (monthly_reconciliations, historical_monthly_totals, third_party_deductions) ---

async function fetchReconciliationsMap(): Promise<Record<string, {
  correnteValue: string;
  poupancaValue: string;
  correnteUrl: string;
  poupancaUrl: string;
}>> {
  const { data, error } = await supabase
    .from('monthly_reconciliations')
    .select('year, month, corrente_value, poupanca_value, corrente_url, poupanca_url');
  if (error) throw error;

  const map: Record<string, { correnteValue: string; poupancaValue: string; correnteUrl: string; poupancaUrl: string }> = {};
  for (const row of data || []) {
    map[`${row.year}-${row.month}`] = {
      correnteValue: row.corrente_value !== null && row.corrente_value !== undefined ? String(row.corrente_value) : '',
      poupancaValue: row.poupanca_value !== null && row.poupanca_value !== undefined ? String(row.poupanca_value) : '',
      correnteUrl: row.corrente_url || '',
      poupancaUrl: row.poupanca_url || ''
    };
  }
  return map;
}

async function fetchHistoricalTotalsMap(): Promise<Record<string, Record<string, { income: number; expense: number }>>> {
  const { data, error } = await supabase
    .from('historical_monthly_totals')
    .select('year, month, income, expense');
  if (error) throw error;

  const map: Record<string, Record<string, { income: number; expense: number }>> = {};
  for (const row of data || []) {
    const y = String(row.year);
    const m = String(row.month);
    if (!map[y]) map[y] = {};
    map[y][m] = {
      income: Number(row.income ?? 0),
      expense: Number(row.expense ?? 0)
    };
  }
  return map;
}

async function fetchDeductionsMap(): Promise<Record<string, Array<{
  id: string;
  description: string;
  income: number;
  expense: number;
}>>> {
  const { data, error } = await supabase
    .from('third_party_deductions')
    .select('id, fiscal_year, description, income, expense, created_at')
    .order('created_at', { ascending: true });
  if (error) throw error;

  const map: Record<string, Array<{ id: string; description: string; income: number; expense: number }>> = {};
  for (const row of data || []) {
    const y = String(row.fiscal_year);
    if (!map[y]) map[y] = [];
    map[y].push({
      id: row.id,
      description: row.description,
      income: Number(row.income ?? 0),
      expense: Number(row.expense ?? 0)
    });
  }
  return map;
}

function parseNullableNumeric(val: string | undefined): number | null {
  if (!val || val.trim() === '') return null;
  const cleaned = val.trim().replace(/[R$\s]/g, '');
  const normalized = cleaned.includes(',')
    ? cleaned.replace(/\./g, '').replace(',', '.')
    : cleaned;
  const num = Number(normalized);
  return Number.isFinite(num) ? Number(num.toFixed(2)) : null;
}

const reconciliationSchema = z.object({
  correnteValue: z.string().optional().default(''),
  poupancaValue: z.string().optional().default(''),
  correnteUrl: safeSingleUrlSchema.optional().default(''),
  poupancaUrl: safeSingleUrlSchema.optional().default('')
});

app.put("/api/reconciliations/:year/:month", requireAuth, requireRole('admin', 'treasurer'), async (req: AuthenticatedRequest, res) => {
  try {
    const year = Number(req.params.year);
    const month = Number(req.params.month);
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 0 || month > 11) {
      return res.status(400).json({ error: 'Ano ou mês inválido.' });
    }

    const parsed = reconciliationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: getValidationError(parsed.error) });
    }

    const payload = {
      year,
      month,
      corrente_value: parseNullableNumeric(parsed.data.correnteValue),
      poupanca_value: parseNullableNumeric(parsed.data.poupancaValue),
      corrente_url: parsed.data.correnteUrl?.trim() || null,
      poupanca_url: parsed.data.poupancaUrl?.trim() || null,
      updated_at: new Date().toISOString()
    };

    const { error } = await supabase
      .from('monthly_reconciliations')
      .upsert(payload, { onConflict: 'year,month' });
    if (error) throw error;

    const authUser = req.authUser!;
    await logAction(
      authUser.email,
      'Atualizou Conferência Mensal',
      `Por "${authUser.full_name}": Período ${month + 1}/${year}`
    );

    res.json({ success: true, key: `${year}-${month}`, data: parsed.data });
  } catch (error: any) {
    console.error('Update reconciliation error:', error);
    res.status(500).json({ error: 'Erro ao salvar conferência mensal.' });
  }
});

const historicalYearSchema = z.object({
  months: z.record(z.string(), z.object({
    income: z.coerce.number().min(0),
    expense: z.coerce.number().min(0)
  })),
  syncPrevDec: z.boolean().optional().default(false)
});

app.put("/api/historical-totals/:year", requireAuth, requireRole('admin', 'treasurer'), async (req: AuthenticatedRequest, res) => {
  try {
    const yearStr = String(req.params.year || '').trim();
    const yearNum = Number(yearStr);
    if (!Number.isInteger(yearNum) || yearNum < 2000 || yearNum > 2100) {
      return res.status(400).json({ error: 'Ano inválido.' });
    }

    const parsed = historicalYearSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: getValidationError(parsed.error) });
    }

    const nowIso = new Date().toISOString();
    const rowsToUpsert: Array<{ year: number; month: number; income: number; expense: number; updated_at: string }> = [];

    for (const [mKey, vals] of Object.entries(parsed.data.months)) {
      const mNum = Number(mKey);
      if (!Number.isInteger(mNum) || mNum < 1 || mNum > 12) continue;
      rowsToUpsert.push({
        year: yearNum,
        month: mNum,
        income: Number(vals.income.toFixed(2)),
        expense: Number(vals.expense.toFixed(2)),
        updated_at: nowIso
      });
    }

    if (parsed.data.syncPrevDec && parsed.data.months['12']) {
      rowsToUpsert.push({
        year: yearNum - 1,
        month: 12,
        income: Number(parsed.data.months['12'].income.toFixed(2)),
        expense: Number(parsed.data.months['12'].expense.toFixed(2)),
        updated_at: nowIso
      });
    }

    if (rowsToUpsert.length > 0) {
      const { error } = await supabase
        .from('historical_monthly_totals')
        .upsert(rowsToUpsert, { onConflict: 'year,month' });
      if (error) throw error;
    }

    const historical_totals = await fetchHistoricalTotalsMap();

    const authUser = req.authUser!;
    await logAction(
      authUser.email,
      'Atualizou Totais Históricos',
      `Por "${authUser.full_name}": Exercício ${yearStr}`
    );

    res.json({ success: true, historical_totals });
  } catch (error: any) {
    console.error('Update historical totals error:', error);
    res.status(500).json({ error: 'Erro ao salvar totais históricos.' });
  }
});

const deductionItemSchema = z.object({
  id: z.string().optional(),
  description: z.string().trim().min(1, 'Descrição obrigatória').max(500),
  income: z.coerce.number().min(0).default(0),
  expense: z.coerce.number().min(0).default(0)
});

app.post("/api/deductions/:year", requireAuth, requireRole('admin', 'treasurer'), async (req: AuthenticatedRequest, res) => {
  try {
    const yearNum = Number(req.params.year);
    if (!Number.isInteger(yearNum) || yearNum < 2000 || yearNum > 2100) {
      return res.status(400).json({ error: 'Ano inválido.' });
    }

    const parsed = deductionItemSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: getValidationError(parsed.error) });
    }

    const newItem = {
      id: parsed.data.id || crypto.randomUUID(),
      description: parsed.data.description,
      income: Number(parsed.data.income.toFixed(2)),
      expense: Number(parsed.data.expense.toFixed(2))
    };

    const { error } = await supabase
      .from('third_party_deductions')
      .insert([{
        id: newItem.id,
        fiscal_year: yearNum,
        description: newItem.description,
        income: newItem.income,
        expense: newItem.expense,
        created_at: new Date().toISOString()
      }]);
    if (error) throw error;

    const deductions = await fetchDeductionsMap();

    const authUser = req.authUser!;
    await logAction(
      authUser.email,
      'Adicionou Repasse de Terceiros',
      `Por "${authUser.full_name}": Exercício ${yearNum}, Desc: ${newItem.description}`
    );

    res.json({ success: true, item: newItem, deductions });
  } catch (error: any) {
    console.error('Add deduction error:', error);
    res.status(500).json({ error: 'Erro ao adicionar repasse.' });
  }
});

app.delete("/api/deductions/:year/:id", requireAuth, requireRole('admin', 'treasurer'), async (req: AuthenticatedRequest, res) => {
  try {
    const yearNum = Number(req.params.year);
    const itemId = String(req.params.id || '').trim();
    if (!Number.isInteger(yearNum) || !itemId) {
      return res.status(400).json({ error: 'Parâmetros inválidos.' });
    }

    const { error } = await supabase
      .from('third_party_deductions')
      .delete()
      .eq('id', itemId)
      .eq('fiscal_year', yearNum);
    if (error) throw error;

    const deductions = await fetchDeductionsMap();

    const authUser = req.authUser!;
    await logAction(
      authUser.email,
      'Removeu Repasse de Terceiros',
      `Por "${authUser.full_name}": Exercício ${yearNum}, ID: ${itemId}`
    );

    res.json({ success: true, deductions });
  } catch (error: any) {
    console.error('Delete deduction error:', error);
    res.status(500).json({ error: 'Erro ao excluir repasse.' });
  }
});

app.put("/api/deductions/:year/sync", requireAuth, requireRole('admin', 'treasurer'), async (req: AuthenticatedRequest, res) => {
  try {
    const yearNum = Number(req.params.year);
    if (!Number.isInteger(yearNum) || yearNum < 2000 || yearNum > 2100) {
      return res.status(400).json({ error: 'Ano inválido.' });
    }

    const parsed = z.object({ items: z.array(deductionItemSchema) }).safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: getValidationError(parsed.error) });
    }

    const nowIso = new Date().toISOString();
    const rowsToInsert = parsed.data.items.map((item, idx) => ({
      id: item.id || `auto-dest-${yearNum}-${idx}-${Date.now()}`,
      fiscal_year: yearNum,
      description: item.description,
      income: Number(item.income.toFixed(2)),
      expense: Number(item.expense.toFixed(2)),
      created_at: nowIso
    }));

    const { error: delError } = await supabase
      .from('third_party_deductions')
      .delete()
      .eq('fiscal_year', yearNum);
    if (delError) throw delError;

    if (rowsToInsert.length > 0) {
      const { error: insError } = await supabase
        .from('third_party_deductions')
        .insert(rowsToInsert);
      if (insError) throw insError;
    }

    const deductions = await fetchDeductionsMap();

    const authUser = req.authUser!;
    await logAction(
      authUser.email,
      'Sincronizou Repasses de Terceiros',
      `Por "${authUser.full_name}": Exercício ${yearNum} (${rowsToInsert.length} itens)`
    );

    res.json({ success: true, deductions });
  } catch (error: any) {
    console.error('Sync deductions error:', error);
    res.status(500).json({ error: 'Erro ao sincronizar repasses.' });
  }
});

// --- SECURE SIGNED UPLOAD ROUTE ---

const ALLOWED_UPLOAD_MIMES: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
};
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

const signUploadSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().min(1),
  fileSize: z.coerce.number().int().positive().max(MAX_UPLOAD_BYTES, 'Arquivo excede o limite máximo de 10 MB'),
  folder: z.string().trim().regex(/^(transactions|reconciliations\/\d{4}\/\d{1,2}|offerings\/\d{4}\/\d{1,2})$/, 'Pasta de destino não permitida')
});

app.post("/api/uploads/sign", requireAuth, requireRole('admin', 'treasurer'), async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = signUploadSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: getValidationError(parsed.error) });
    }

    const { mimeType, folder } = parsed.data;
    const ext = ALLOWED_UPLOAD_MIMES[mimeType.toLowerCase()];
    if (!ext) {
      return res.status(400).json({
        error: 'Tipo de arquivo não permitido. Envie apenas PDF, JPG, PNG ou WEBP.'
      });
    }

    const filePath = `${folder}/${crypto.randomUUID()}_${Date.now()}.${ext}`;
    const { data, error } = await supabase.storage
      .from('attachments')
      .createSignedUploadUrl(filePath);

    if (error || !data) {
      throw error || new Error('Falha ao gerar URL de upload.');
    }

    const { data: { publicUrl } } = supabase.storage
      .from('attachments')
      .getPublicUrl(filePath);

    res.json({
      success: true,
      path: data.path,
      token: data.token,
      signedUrl: data.signedUrl,
      publicUrl
    });
  } catch (error: any) {
    console.error('Sign upload error:', error);
    res.status(500).json({ error: 'Erro ao autorizar upload do arquivo.' });
  }
});

// --- BILLS PAYABLE (CONTAS A PAGAR) ROUTES ---

function isMissingTableError(error: any): boolean {
  const code = String(error?.code || '');
  const msg = String(error?.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table')
  );
}

async function readSettingsJsonArray<T>(key: string): Promise<T[]> {
  const { data } = await supabase
    .from('settings')
    .select('value')
    .eq('key', key)
    .maybeSingle();
  if (!data?.value) return [];
  try {
    const parsed = typeof data.value === 'string' ? JSON.parse(data.value) : data.value;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeSettingsJsonArray(key: string, items: any[]): Promise<void> {
  const { error } = await supabase
    .from('settings')
    .upsert({ key, value: JSON.stringify(items) }, { onConflict: 'key' });
  if (error) throw error;
}

const optionalAmountSchema = z.union([z.null(), z.literal(''), z.coerce.number().min(0)]).optional();

const recurringBillCreateSchema = z.object({
  title: z.string().trim().min(1, 'Nome da conta é obrigatório').max(180),
  category_id: z.string().trim().optional().nullable(),
  due_day: z.coerce.number().int().min(1, 'Dia entre 1 e 31').max(31, 'Dia entre 1 e 31').default(10),
  default_amount: optionalAmountSchema,
  account: z.enum(['Corrente', 'Poupança']).default('Corrente'),
  notes: z.string().trim().max(500).optional().nullable(),
  is_active: z.boolean().default(true)
});

const recurringBillUpdateSchema = recurringBillCreateSchema.partial();

const monthlyBillCreateSchema = z.object({
  year_month: z.string().regex(/^\d{4}-\d{2}$/, 'Mês inválido (use YYYY-MM)'),
  title: z.string().trim().min(1, 'Nome da conta é obrigatório').max(180),
  category_id: z.string().trim().optional().nullable(),
  due_day: z.coerce.number().int().min(1).max(31).default(10),
  expected_amount: optionalAmountSchema,
  account: z.enum(['Corrente', 'Poupança']).default('Corrente'),
  notes: z.string().trim().max(500).optional().nullable()
});

const monthlyBillPaySchema = z.object({
  id: z.string().trim().optional().nullable(),
  year_month: z.string().regex(/^\d{4}-\d{2}$/, 'Mês inválido (use YYYY-MM)'),
  recurring_bill_id: z.string().trim().optional().nullable(),
  title: z.string().trim().min(1, 'Nome da conta é obrigatório').max(180),
  category_id: z.string().trim().optional().nullable(),
  due_day: z.coerce.number().int().min(1).max(31).default(10),
  expected_amount: optionalAmountSchema,
  status: z.enum(['pending', 'paid', 'skipped']),
  paid_amount: optionalAmountSchema,
  paid_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable().or(z.literal('')),
  transaction_id: z.string().trim().optional().nullable(),
  account: z.enum(['Corrente', 'Poupança']).default('Corrente'),
  notes: z.string().trim().max(500).optional().nullable(),
  createTransaction: z.boolean().optional().default(false)
});

function parseOptionalAmount(val: number | '' | null | undefined): number | null {
  if (val === '' || val === null || val === undefined) return null;
  const n = Number(val);
  return Number.isFinite(n) ? Number(n.toFixed(2)) : null;
}

app.get("/api/bills", requireAuth, async (req, res) => {
  try {
    const yearMonth = typeof req.query.yearMonth === 'string' ? req.query.yearMonth.trim() : '';
    if (yearMonth && !/^\d{4}-\d{2}$/.test(yearMonth)) {
      return res.status(400).json({ error: 'Parâmetro yearMonth inválido (use YYYY-MM).' });
    }

    const { data: recurringData, error: recErr } = await supabase
      .from('recurring_bills')
      .select('*')
      .order('due_day', { ascending: true })
      .order('title', { ascending: true });

    if (recErr && isMissingTableError(recErr)) {
      const recurringBills = await readSettingsJsonArray<any>('recurring_bills_fallback');
      const allMonthly = await readSettingsJsonArray<any>('monthly_bill_items_fallback');
      const monthlyItems = yearMonth
        ? allMonthly.filter((it) => it.year_month === yearMonth)
        : allMonthly;
      recurringBills.sort((a, b) => (a.due_day || 10) - (b.due_day || 10) || String(a.title || '').localeCompare(String(b.title || '')));
      return res.json({ recurringBills, monthlyItems, storageMode: 'fallback' });
    }
    if (recErr) throw recErr;

    let monthlyQuery = supabase
      .from('monthly_bill_items')
      .select('*')
      .order('due_day', { ascending: true })
      .order('title', { ascending: true });

    if (yearMonth) {
      monthlyQuery = monthlyQuery.eq('year_month', yearMonth);
    }

    const { data: monthlyData, error: monErr } = await monthlyQuery;
    if (monErr) throw monErr;

    res.json({
      recurringBills: (recurringData || []).map((r: any) => ({
        ...r,
        default_amount: r.default_amount !== null && r.default_amount !== undefined ? Number(r.default_amount) : null
      })),
      monthlyItems: (monthlyData || []).map((m: any) => ({
        ...m,
        expected_amount: m.expected_amount !== null && m.expected_amount !== undefined ? Number(m.expected_amount) : null,
        paid_amount: m.paid_amount !== null && m.paid_amount !== undefined ? Number(m.paid_amount) : null
      })),
      storageMode: 'structured'
    });
  } catch (error: any) {
    console.error('Get bills error:', error);
    res.status(500).json({ error: 'Erro ao carregar contas a pagar.' });
  }
});

app.post("/api/bills/recurring", requireAuth, requireRole('admin', 'treasurer'), async (req: AuthenticatedRequest, res) => {
  try {
    const isBulk = Array.isArray(req.body?.items);
    const rawItems = isBulk ? req.body.items : [req.body];
    if (rawItems.length === 0 || rawItems.length > 50) {
      return res.status(400).json({ error: 'Informe entre 1 e 50 contas fixas por vez.' });
    }

    const nowIso = new Date().toISOString();
    const rows: any[] = [];
    for (const raw of rawItems) {
      const parsed = recurringBillCreateSchema.safeParse(raw);
      if (!parsed.success) {
        return res.status(400).json({ error: getValidationError(parsed.error) });
      }
      const v = parsed.data;
      rows.push({
        id: crypto.randomUUID(),
        title: v.title,
        category_id: v.category_id || null,
        due_day: v.due_day,
        default_amount: parseOptionalAmount(v.default_amount),
        account: v.account,
        notes: v.notes || null,
        is_active: v.is_active,
        created_at: nowIso,
        updated_at: nowIso
      });
    }

    const { data, error } = await supabase
      .from('recurring_bills')
      .insert(rows)
      .select();

    let savedRows = data || rows;
    if (error && isMissingTableError(error)) {
      const existing = await readSettingsJsonArray<any>('recurring_bills_fallback');
      await writeSettingsJsonArray('recurring_bills_fallback', [...existing, ...rows]);
      savedRows = rows;
    } else if (error) {
      throw error;
    }

    const authUser = req.authUser!;
    await logAction(
      authUser.email,
      isBulk ? 'Importou Contas Fixas' : 'Criou Conta Fixa',
      `Por "${authUser.full_name}": ${rows.map((r) => r.title).join(', ')}`
    );

    res.json({ success: true, item: savedRows[0], items: savedRows });
  } catch (error: any) {
    console.error('Create recurring bill error:', error);
    res.status(500).json({ error: 'Erro ao criar conta fixa.' });
  }
});

app.put("/api/bills/recurring/bulk-schedule", requireAuth, requireRole('admin', 'treasurer'), async (req: AuthenticatedRequest, res) => {
  try {
    const bulkSchema = z.object({
      items: z.array(z.object({
        id: z.string().trim().min(1),
        due_day: z.coerce.number().int().min(1).max(31),
        default_amount: optionalAmountSchema
      })).min(1).max(100)
    });
    const parsed = bulkSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: getValidationError(parsed.error) });
    }

    const nowIso = new Date().toISOString();
    let useFallback = false;

    for (const item of parsed.data.items) {
      const updates: Record<string, any> = {
        due_day: item.due_day,
        updated_at: nowIso
      };
      if (item.default_amount !== undefined) {
        updates.default_amount = parseOptionalAmount(item.default_amount);
      }

      const { error } = await supabase
        .from('recurring_bills')
        .update(updates)
        .eq('id', item.id);

      if (error && isMissingTableError(error)) {
        useFallback = true;
        break;
      } else if (error) {
        throw error;
      }
    }

    if (useFallback) {
      const existing = await readSettingsJsonArray<any>('recurring_bills_fallback');
      const mapById = new Map(parsed.data.items.map((i) => [i.id, i]));
      const updated = existing.map((rec) => {
        const patch = mapById.get(rec.id);
        if (!patch) return rec;
        return {
          ...rec,
          due_day: patch.due_day,
          default_amount: patch.default_amount !== undefined ? parseOptionalAmount(patch.default_amount) : rec.default_amount,
          updated_at: nowIso
        };
      });
      await writeSettingsJsonArray('recurring_bills_fallback', updated);
    }

    const authUser = req.authUser!;
    await logAction(
      authUser.email,
      'Atualizou Vencimentos em Lote',
      `Por "${authUser.full_name}": ${parsed.data.items.length} conta(s) fixa(s) atualizada(s)`
    );

    res.json({ success: true, updatedCount: parsed.data.items.length });
  } catch (error: any) {
    console.error('Bulk update recurring bills error:', error);
    res.status(500).json({ error: 'Erro ao atualizar vencimentos das contas fixas.' });
  }
});

app.put("/api/bills/recurring/:id", requireAuth, requireRole('admin', 'treasurer'), async (req: AuthenticatedRequest, res) => {
  try {
    const id = String(req.params.id || '').trim();
    const parsed = recurringBillUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: getValidationError(parsed.error) });
    }

    const v = parsed.data;
    const updates: Record<string, any> = { updated_at: new Date().toISOString() };
    if (v.title !== undefined) updates.title = v.title;
    if (v.category_id !== undefined) updates.category_id = v.category_id || null;
    if (v.due_day !== undefined) updates.due_day = v.due_day;
    if (v.default_amount !== undefined) updates.default_amount = parseOptionalAmount(v.default_amount);
    if (v.account !== undefined) updates.account = v.account;
    if (v.notes !== undefined) updates.notes = v.notes || null;
    if (v.is_active !== undefined) updates.is_active = v.is_active;

    const { data, error } = await supabase
      .from('recurring_bills')
      .update(updates)
      .eq('id', id)
      .select()
      .single();

    let updatedItem = data;
    if (error && isMissingTableError(error)) {
      const existing = await readSettingsJsonArray<any>('recurring_bills_fallback');
      const idx = existing.findIndex((r) => r.id === id);
      if (idx === -1) return res.status(404).json({ error: 'Conta fixa não encontrada.' });
      existing[idx] = { ...existing[idx], ...updates };
      await writeSettingsJsonArray('recurring_bills_fallback', existing);
      updatedItem = existing[idx];
    } else if (error) {
      throw error;
    }

    const authUser = req.authUser!;
    await logAction(
      authUser.email,
      'Atualizou Conta Fixa',
      `Por "${authUser.full_name}": ${updatedItem?.title || id}`
    );

    res.json({ success: true, item: updatedItem });
  } catch (error: any) {
    console.error('Update recurring bill error:', error);
    res.status(500).json({ error: 'Erro ao atualizar conta fixa.' });
  }
});

app.delete("/api/bills/recurring/:id", requireAuth, requireRole('admin', 'treasurer'), async (req: AuthenticatedRequest, res) => {
  try {
    const id = String(req.params.id || '').trim();
    const { error } = await supabase
      .from('recurring_bills')
      .delete()
      .eq('id', id);

    if (error && isMissingTableError(error)) {
      const existing = await readSettingsJsonArray<any>('recurring_bills_fallback');
      await writeSettingsJsonArray('recurring_bills_fallback', existing.filter((r) => r.id !== id));
    } else if (error) {
      throw error;
    }

    const authUser = req.authUser!;
    await logAction(
      authUser.email,
      'Excluiu Conta Fixa',
      `Por "${authUser.full_name}": ID ${id}`
    );

    res.json({ success: true });
  } catch (error: any) {
    console.error('Delete recurring bill error:', error);
    res.status(500).json({ error: 'Erro ao excluir conta fixa.' });
  }
});

app.post("/api/bills/monthly", requireAuth, requireRole('admin', 'treasurer'), async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = monthlyBillCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: getValidationError(parsed.error) });
    }

    const v = parsed.data;
    const nowIso = new Date().toISOString();
    const row = {
      id: crypto.randomUUID(),
      year_month: v.year_month,
      recurring_bill_id: null,
      title: v.title,
      category_id: v.category_id || null,
      due_day: v.due_day,
      expected_amount: parseOptionalAmount(v.expected_amount),
      status: 'pending' as const,
      paid_amount: null,
      paid_date: null,
      transaction_id: null,
      account: v.account,
      notes: v.notes || null,
      created_at: nowIso,
      updated_at: nowIso
    };

    const { data, error } = await supabase
      .from('monthly_bill_items')
      .insert([row])
      .select()
      .single();

    let saved = data || row;
    if (error && isMissingTableError(error)) {
      const existing = await readSettingsJsonArray<any>('monthly_bill_items_fallback');
      await writeSettingsJsonArray('monthly_bill_items_fallback', [...existing, row]);
      saved = row;
    } else if (error) {
      throw error;
    }

    const authUser = req.authUser!;
    await logAction(
      authUser.email,
      'Criou Conta Avulsa',
      `Por "${authUser.full_name}": ${v.title} (${v.year_month})`
    );

    res.json({ success: true, item: saved });
  } catch (error: any) {
    console.error('Create monthly bill error:', error);
    res.status(500).json({ error: 'Erro ao criar conta avulsa do mês.' });
  }
});

app.put("/api/bills/monthly/pay", requireAuth, requireRole('admin', 'treasurer'), async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = monthlyBillPaySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: getValidationError(parsed.error) });
    }

    const authUser = req.authUser!;
    const v = parsed.data;
    const nowIso = new Date().toISOString();
    const paidAmount = parseOptionalAmount(v.paid_amount);
    const expectedAmount = parseOptionalAmount(v.expected_amount);
    const paidDate = v.paid_date ? v.paid_date : null;
    let finalTransactionId = v.transaction_id || null;
    let createdTransaction: any = null;

    // Idempotência: se o registro já estiver vinculado a um lançamento no banco, não cria outro duplicado
    let existingLinkedTxId: string | null = null;
    if (v.status === 'paid' && v.createTransaction) {
      if (v.id) {
        const { data: ex } = await supabase.from('monthly_bill_items').select('transaction_id').eq('id', v.id).maybeSingle();
        existingLinkedTxId = ex?.transaction_id || null;
      } else if (v.recurring_bill_id) {
        const { data: ex } = await supabase
          .from('monthly_bill_items')
          .select('transaction_id')
          .eq('year_month', v.year_month)
          .eq('recurring_bill_id', v.recurring_bill_id)
          .maybeSingle();
        existingLinkedTxId = ex?.transaction_id || null;
      }
      if (existingLinkedTxId) {
        finalTransactionId = existingLinkedTxId;
      }
    }

    if (v.status === 'paid' && v.createTransaction && !existingLinkedTxId) {
      if (!paidAmount || paidAmount <= 0) {
        return res.status(400).json({ error: 'Informe um valor pago maior que zero para criar o lançamento no caixa.' });
      }
      if (!paidDate) {
        return res.status(400).json({ error: 'Informe a data do pagamento para criar o lançamento no caixa.' });
      }
      if (!v.category_id) {
        return res.status(400).json({ error: 'Selecione uma categoria para criar o lançamento no caixa.' });
      }

      const txPayload = {
        id: crypto.randomUUID(),
        date: paidDate,
        time: null,
        description: v.title,
        amount: paidAmount,
        type: 'expense',
        category_id: v.category_id,
        account: v.account,
        observation: v.notes ? `[Contas a Pagar] ${v.notes}` : '[Contas a Pagar] Baixa mensal registrada',
        attachment_url: null,
        user_id: authUser.id,
        status: 'completed'
      };

      const { data: txData, error: txErr } = await supabase
        .from('transactions')
        .insert([txPayload])
        .select()
        .single();
      if (txErr) throw txErr;

      finalTransactionId = txData.id;
      createdTransaction = txData;
    }

    const payload = {
      year_month: v.year_month,
      recurring_bill_id: v.recurring_bill_id || null,
      title: v.title,
      category_id: v.category_id || null,
      due_day: v.due_day,
      expected_amount: expectedAmount,
      status: v.status,
      paid_amount: v.status === 'paid' ? paidAmount : null,
      paid_date: v.status === 'paid' ? paidDate : null,
      transaction_id: v.status === 'paid' ? finalTransactionId : null,
      account: v.account,
      notes: v.notes || null,
      updated_at: nowIso
    };

    let savedItem: any = null;
    let useFallback = false;

    if (v.id) {
      const { data, error } = await supabase
        .from('monthly_bill_items')
        .update(payload)
        .eq('id', v.id)
        .select()
        .single();
      if (error && isMissingTableError(error)) {
        useFallback = true;
      } else if (error) {
        throw error;
      } else {
        savedItem = data;
      }
    } else if (v.recurring_bill_id) {
      const { data: existingRow, error: findErr } = await supabase
        .from('monthly_bill_items')
        .select('id')
        .eq('year_month', v.year_month)
        .eq('recurring_bill_id', v.recurring_bill_id)
        .maybeSingle();

      if (findErr && isMissingTableError(findErr)) {
        useFallback = true;
      } else if (findErr) {
        throw findErr;
      } else if (existingRow?.id) {
        const { data, error } = await supabase
          .from('monthly_bill_items')
          .update(payload)
          .eq('id', existingRow.id)
          .select()
          .single();
        if (error) throw error;
        savedItem = data;
      } else {
        const { data, error } = await supabase
          .from('monthly_bill_items')
          .insert([{ id: crypto.randomUUID(), created_at: nowIso, ...payload }])
          .select()
          .single();
        if (error) throw error;
        savedItem = data;
      }
    } else {
      const { data, error } = await supabase
        .from('monthly_bill_items')
        .insert([{ id: crypto.randomUUID(), created_at: nowIso, ...payload }])
        .select()
        .single();
      if (error && isMissingTableError(error)) {
        useFallback = true;
      } else if (error) {
        throw error;
      } else {
        savedItem = data;
      }
    }

    if (useFallback) {
      const all = await readSettingsJsonArray<any>('monthly_bill_items_fallback');
      const idx = v.id
        ? all.findIndex((it) => it.id === v.id)
        : v.recurring_bill_id
          ? all.findIndex((it) => it.year_month === v.year_month && it.recurring_bill_id === v.recurring_bill_id)
          : -1;

      if (idx >= 0) {
        all[idx] = { ...all[idx], ...payload };
        savedItem = all[idx];
      } else {
        savedItem = { id: crypto.randomUUID(), created_at: nowIso, ...payload };
        all.push(savedItem);
      }
      await writeSettingsJsonArray('monthly_bill_items_fallback', all);
    }

    const actionLabel =
      v.status === 'paid'
        ? 'Registrou Pagamento de Conta'
        : v.status === 'skipped'
          ? 'Marcou Conta como Dispensada'
          : 'Reabriu Conta para Pendente';

    await logAction(
      authUser.email,
      actionLabel,
      `Por "${authUser.full_name}": ${v.title} (${v.year_month})${paidAmount ? ` — R$ ${paidAmount.toFixed(2)}` : ''}${createdTransaction ? ' [Lançada no caixa]' : ''}`
    );

    res.json({ success: true, item: savedItem, createdTransaction });
  } catch (error: any) {
    console.error('Pay monthly bill error:', error);
    res.status(500).json({ error: 'Erro ao atualizar status do pagamento.' });
  }
});

app.put("/api/bills/monthly/:id", requireAuth, requireRole('admin', 'treasurer'), async (req: AuthenticatedRequest, res) => {
  try {
    const id = String(req.params.id || '').trim();
    const parsed = monthlyBillCreateSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: getValidationError(parsed.error) });
    }

    const v = parsed.data;
    const updates: Record<string, any> = { updated_at: new Date().toISOString() };
    if (v.year_month !== undefined) updates.year_month = v.year_month;
    if (v.title !== undefined) updates.title = v.title;
    if (v.category_id !== undefined) updates.category_id = v.category_id || null;
    if (v.due_day !== undefined) updates.due_day = v.due_day;
    if (v.expected_amount !== undefined) updates.expected_amount = parseOptionalAmount(v.expected_amount);
    if (v.account !== undefined) updates.account = v.account;
    if (v.notes !== undefined) updates.notes = v.notes || null;

    const { data, error } = await supabase
      .from('monthly_bill_items')
      .update(updates)
      .eq('id', id)
      .select()
      .single();

    let updatedItem = data;
    if (error && isMissingTableError(error)) {
      const existing = await readSettingsJsonArray<any>('monthly_bill_items_fallback');
      const idx = existing.findIndex((m) => m.id === id);
      if (idx === -1) return res.status(404).json({ error: 'Conta mensal não encontrada.' });
      existing[idx] = { ...existing[idx], ...updates };
      await writeSettingsJsonArray('monthly_bill_items_fallback', existing);
      updatedItem = existing[idx];
    } else if (error) {
      throw error;
    }

    const authUser = req.authUser!;
    await logAction(
      authUser.email,
      'Atualizou Conta Mensal',
      `Por "${authUser.full_name}": ${updatedItem?.title || id}`
    );

    res.json({ success: true, item: updatedItem });
  } catch (error: any) {
    console.error('Update monthly bill error:', error);
    res.status(500).json({ error: 'Erro ao atualizar conta do mês.' });
  }
});

app.delete("/api/bills/monthly/:id", requireAuth, requireRole('admin', 'treasurer'), async (req: AuthenticatedRequest, res) => {
  try {
    const id = String(req.params.id || '').trim();
    const { error } = await supabase
      .from('monthly_bill_items')
      .delete()
      .eq('id', id);

    if (error && isMissingTableError(error)) {
      const existing = await readSettingsJsonArray<any>('monthly_bill_items_fallback');
      await writeSettingsJsonArray('monthly_bill_items_fallback', existing.filter((m) => m.id !== id));
    } else if (error) {
      throw error;
    }

    const authUser = req.authUser!;
    await logAction(
      authUser.email,
      'Removeu Conta Mensal',
      `Por "${authUser.full_name}": ID ${id}`
    );

    res.json({ success: true });
  } catch (error: any) {
    console.error('Delete monthly bill error:', error);
    res.status(500).json({ error: 'Erro ao excluir conta do mês.' });
  }
});

// --- WORSHIP OFFERINGS (OFERTAS DE CULTO / ENVELOPES & DEPÓSITOS) ROUTES ---

const worshipOfferingPayloadSchema = z.object({
  service_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data do culto inválida (use YYYY-MM-DD)'),
  service_name: z.string().trim().min(1, 'Informe a identificação do culto').max(160).default('Culto de Domingo'),
  envelope_amount: z.coerce.number().min(0, 'Valor no envelope inválido'),
  deposited_amount: optionalAmountSchema,
  deposit_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable().or(z.literal('')),
  status: z.enum(['pending_deposit', 'deposited']).default('pending_deposit'),
  account: z.enum(['Corrente', 'Poupança']).default('Corrente'),
  counted_by: z.string().trim().max(240).optional().nullable(),
  notes: z.string().trim().max(600).optional().nullable(),
  envelope_urls: z.array(safeSingleUrlSchema.refine((u) => u.length > 0, 'URL de envelope vazia')).max(20).default([]),
  receipt_urls: z.array(safeSingleUrlSchema.refine((u) => u.length > 0, 'URL de comprovante vazia')).max(20).default([]),
  transaction_id: z.string().trim().optional().nullable(),
  createTransaction: z.boolean().optional().default(false),
  category_id: z.string().trim().optional().nullable()
});

function normalizeOfferingRow(row: any) {
  return {
    ...row,
    envelope_amount: Number(row.envelope_amount || 0),
    deposited_amount:
      row.deposited_amount !== null && row.deposited_amount !== undefined
        ? Number(row.deposited_amount)
        : null,
    envelope_urls: Array.isArray(row.envelope_urls) ? row.envelope_urls : [],
    receipt_urls: Array.isArray(row.receipt_urls) ? row.receipt_urls : []
  };
}

app.get("/api/worship-offerings", requireAuth, async (req, res) => {
  try {
    const yearMonth = typeof req.query.yearMonth === 'string' ? req.query.yearMonth.trim() : '';
    if (yearMonth && !/^\d{4}-\d{2}$/.test(yearMonth)) {
      return res.status(400).json({ error: 'Parâmetro yearMonth inválido (use YYYY-MM).' });
    }

    let query = supabase
      .from('worship_offerings')
      .select('*')
      .order('service_date', { ascending: false })
      .order('created_at', { ascending: false });

    if (yearMonth) {
      query = query.like('service_date', `${yearMonth}-%`);
    }

    const { data, error } = await query;
    if (error && isMissingTableError(error)) {
      const all = await readSettingsJsonArray<any>('worship_offerings_fallback');
      const filtered = yearMonth
        ? all.filter((it) => String(it.service_date || '').startsWith(`${yearMonth}-`))
        : all;
      filtered.sort((a, b) => String(b.service_date || '').localeCompare(String(a.service_date || '')));
      return res.json({ items: filtered.map(normalizeOfferingRow), storageMode: 'fallback' });
    }
    if (error) throw error;

    res.json({ items: (data || []).map(normalizeOfferingRow), storageMode: 'structured' });
  } catch (error: any) {
    console.error('Get worship offerings error:', error);
    res.status(500).json({ error: 'Erro ao carregar ofertas de culto.' });
  }
});

app.post("/api/worship-offerings", requireAuth, requireRole('admin', 'treasurer'), async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = worshipOfferingPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: getValidationError(parsed.error) });
    }

    const authUser = req.authUser!;
    const v = parsed.data;
    const nowIso = new Date().toISOString();
    const depositedAmount = parseOptionalAmount(v.deposited_amount);
    const depositDate = v.deposit_date ? v.deposit_date : null;
    let finalTransactionId = v.transaction_id || null;
    let createdTransaction: any = null;

    if (v.createTransaction) {
      const txAmount = depositedAmount && depositedAmount > 0 ? depositedAmount : v.envelope_amount;
      if (!txAmount || txAmount <= 0) {
        return res.status(400).json({ error: 'Informe um valor maior que zero para lançar no caixa.' });
      }
      if (!v.category_id) {
        return res.status(400).json({ error: 'Selecione a categoria de receita para lançar no caixa.' });
      }

      const attachments = [...v.receipt_urls, ...v.envelope_urls];
      const txPayload = {
        id: crypto.randomUUID(),
        date: depositDate || v.service_date,
        time: null,
        description: `${v.service_name} (${v.service_date.split('-').reverse().join('/')})`,
        amount: Number(txAmount.toFixed(2)),
        type: 'income',
        category_id: v.category_id,
        account: v.account,
        observation: v.notes
          ? `[Ofertas de Culto] ${v.notes}`
          : `[Ofertas de Culto] Contagem: ${v.counted_by || 'Tesouraria'}`,
        attachment_url: attachments.length > 0 ? JSON.stringify(attachments) : null,
        user_id: authUser.id,
        status: 'completed'
      };

      const { data: txData, error: txErr } = await supabase
        .from('transactions')
        .insert([txPayload])
        .select()
        .single();
      if (txErr) throw txErr;

      finalTransactionId = txData.id;
      createdTransaction = txData;
    }

    const row = {
      id: crypto.randomUUID(),
      service_date: v.service_date,
      service_name: v.service_name,
      envelope_amount: Number(v.envelope_amount.toFixed(2)),
      deposited_amount: v.status === 'deposited' ? (depositedAmount ?? Number(v.envelope_amount.toFixed(2))) : depositedAmount,
      deposit_date: depositDate,
      status: v.status,
      account: v.account,
      counted_by: v.counted_by || null,
      notes: v.notes || null,
      envelope_urls: v.envelope_urls,
      receipt_urls: v.receipt_urls,
      transaction_id: finalTransactionId,
      created_at: nowIso,
      updated_at: nowIso
    };

    const { data, error } = await supabase
      .from('worship_offerings')
      .insert([row])
      .select()
      .single();

    let saved = data || row;
    if (error && isMissingTableError(error)) {
      const existing = await readSettingsJsonArray<any>('worship_offerings_fallback');
      await writeSettingsJsonArray('worship_offerings_fallback', [row, ...existing]);
      saved = row;
    } else if (error) {
      throw error;
    }

    await logAction(
      authUser.email,
      'Registrou Oferta de Culto',
      `Por "${authUser.full_name}": ${v.service_name} (${v.service_date}) — Envelope: R$ ${row.envelope_amount.toFixed(2)}${createdTransaction ? ' [Lançada no caixa]' : ''}`
    );

    res.json({ success: true, item: normalizeOfferingRow(saved), createdTransaction });
  } catch (error: any) {
    console.error('Create worship offering error:', error);
    res.status(500).json({ error: 'Erro ao registrar oferta de culto.' });
  }
});

app.put("/api/worship-offerings/:id", requireAuth, requireRole('admin', 'treasurer'), async (req: AuthenticatedRequest, res) => {
  try {
    const id = String(req.params.id || '').trim();
    const parsed = worshipOfferingPayloadSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: getValidationError(parsed.error) });
    }

    const authUser = req.authUser!;
    const v = parsed.data;
    const nowIso = new Date().toISOString();
    let finalTransactionId = v.transaction_id;
    let createdTransaction: any = null;

    // Busca registro atual para idempotência e limpeza de anexos removidos do Storage
    const { data: exOff } = await supabase
      .from('worship_offerings')
      .select('transaction_id, envelope_urls, receipt_urls')
      .eq('id', id)
      .maybeSingle();

    const existingOfferingTxId: string | null = exOff?.transaction_id || null;
    if (v.createTransaction && existingOfferingTxId) {
      finalTransactionId = existingOfferingTxId;
    }

    if (v.createTransaction && !existingOfferingTxId) {
      const depositedAmount = parseOptionalAmount(v.deposited_amount);
      const txAmount = depositedAmount && depositedAmount > 0 ? depositedAmount : (v.envelope_amount ?? 0);
      if (!txAmount || txAmount <= 0) {
        return res.status(400).json({ error: 'Informe um valor maior que zero para lançar no caixa.' });
      }
      if (!v.category_id) {
        return res.status(400).json({ error: 'Selecione a categoria de receita para lançar no caixa.' });
      }

      const attachments = [...(v.receipt_urls || []), ...(v.envelope_urls || [])];
      const serviceDateStr = v.service_date || getBrazilTodayIso();
      const txPayload = {
        id: crypto.randomUUID(),
        date: v.deposit_date || serviceDateStr,
        time: null,
        description: `${v.service_name || 'Ofertas de Culto'} (${serviceDateStr.split('-').reverse().join('/')})`,
        amount: Number(txAmount.toFixed(2)),
        type: 'income',
        category_id: v.category_id,
        account: v.account || 'Corrente',
        observation: v.notes
          ? `[Ofertas de Culto] ${v.notes}`
          : `[Ofertas de Culto] Contagem: ${v.counted_by || 'Tesouraria'}`,
        attachment_url: attachments.length > 0 ? JSON.stringify(attachments) : null,
        user_id: authUser.id,
        status: 'completed'
      };

      const { data: txData, error: txErr } = await supabase
        .from('transactions')
        .insert([txPayload])
        .select()
        .single();
      if (txErr) throw txErr;

      finalTransactionId = txData.id;
      createdTransaction = txData;
    }

    const updates: Record<string, any> = { updated_at: nowIso };
    if (v.service_date !== undefined) updates.service_date = v.service_date;
    if (v.service_name !== undefined) updates.service_name = v.service_name;
    if (v.envelope_amount !== undefined) updates.envelope_amount = Number(v.envelope_amount.toFixed(2));
    if (v.deposited_amount !== undefined) updates.deposited_amount = parseOptionalAmount(v.deposited_amount);
    if (v.deposit_date !== undefined) updates.deposit_date = v.deposit_date ? v.deposit_date : null;
    if (v.status !== undefined) updates.status = v.status;
    if (v.account !== undefined) updates.account = v.account;
    if (v.counted_by !== undefined) updates.counted_by = v.counted_by || null;
    if (v.notes !== undefined) updates.notes = v.notes || null;
    if (v.envelope_urls !== undefined) updates.envelope_urls = v.envelope_urls;
    if (v.receipt_urls !== undefined) updates.receipt_urls = v.receipt_urls;
    if (finalTransactionId !== undefined) updates.transaction_id = finalTransactionId || null;

    const { data, error } = await supabase
      .from('worship_offerings')
      .update(updates)
      .eq('id', id)
      .select()
      .single();

    let saved = data;
    if (error && isMissingTableError(error)) {
      const existing = await readSettingsJsonArray<any>('worship_offerings_fallback');
      const idx = existing.findIndex((it) => it.id === id);
      if (idx === -1) return res.status(404).json({ error: 'Registro não encontrado.' });
      existing[idx] = { ...existing[idx], ...updates };
      await writeSettingsJsonArray('worship_offerings_fallback', existing);
      saved = existing[idx];
    } else if (error) {
      throw error;
    }

    if (exOff && (v.envelope_urls !== undefined || v.receipt_urls !== undefined)) {
      const prevPaths = [
        ...extractStoragePathsFromValue(Array.isArray(exOff.envelope_urls) ? exOff.envelope_urls : []),
        ...extractStoragePathsFromValue(Array.isArray(exOff.receipt_urls) ? exOff.receipt_urls : []),
      ];
      const nextPaths = new Set([
        ...extractStoragePathsFromValue(Array.isArray(saved?.envelope_urls) ? saved.envelope_urls : []),
        ...extractStoragePathsFromValue(Array.isArray(saved?.receipt_urls) ? saved.receipt_urls : []),
      ]);
      const removedPaths = prevPaths.filter((p) => !nextPaths.has(p));
      if (removedPaths.length > 0 && !saved?.transaction_id) {
        await cleanupStoragePaths(removedPaths);
      }
    }

    await logAction(
      authUser.email,
      'Atualizou Oferta de Culto',
      `Por "${authUser.full_name}": ${saved?.service_name || id} (${saved?.service_date || ''})${createdTransaction ? ' [Lançada no caixa]' : ''}`
    );

    res.json({ success: true, item: normalizeOfferingRow(saved), createdTransaction });
  } catch (error: any) {
    console.error('Update worship offering error:', error);
    res.status(500).json({ error: 'Erro ao atualizar oferta de culto.' });
  }
});

app.delete("/api/worship-offerings/:id", requireAuth, requireRole('admin', 'treasurer'), async (req: AuthenticatedRequest, res) => {
  try {
    const id = String(req.params.id || '').trim();
    const { data: existingOffering } = await supabase
      .from('worship_offerings')
      .select('envelope_urls, receipt_urls, transaction_id')
      .eq('id', id)
      .maybeSingle();

    const { error } = await supabase
      .from('worship_offerings')
      .delete()
      .eq('id', id);

    if (error && isMissingTableError(error)) {
      const existing = await readSettingsJsonArray<any>('worship_offerings_fallback');
      await writeSettingsJsonArray('worship_offerings_fallback', existing.filter((it) => it.id !== id));
    } else if (error) {
      throw error;
    }

    if (existingOffering && !existingOffering.transaction_id) {
      const paths = [
        ...extractStoragePathsFromValue(Array.isArray(existingOffering.envelope_urls) ? existingOffering.envelope_urls : []),
        ...extractStoragePathsFromValue(Array.isArray(existingOffering.receipt_urls) ? existingOffering.receipt_urls : []),
      ];
      await cleanupStoragePaths(paths);
    }

    const authUser = req.authUser!;
    await logAction(
      authUser.email,
      'Excluiu Oferta de Culto',
      `Por "${authUser.full_name}": ID ${id}`
    );

    res.json({ success: true });
  } catch (error: any) {
    console.error('Delete worship offering error:', error);
    res.status(500).json({ error: 'Erro ao excluir registro de oferta de culto.' });
  }
});

export { app };
export default app;
