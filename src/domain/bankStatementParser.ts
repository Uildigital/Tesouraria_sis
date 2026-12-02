import { Category, Transaction, TransactionType } from '../types';
import { parseAmount } from '../lib/utils';
import { toCents } from './finance';

export interface ParsedStatementEntry {
  tempId: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  description: string;
  originalDescription: string;
  amount: number; // sempre positivo
  type: TransactionType;
  fitid?: string;
}

export interface ParsedBankStatement {
  format: 'ofx' | 'csv';
  bankName?: string;
  accountHint?: 'Corrente' | 'Poupança';
  accountNumber?: string;
  startDate?: string;
  endDate?: string;
  ledgerBalance?: number;
  entries: ParsedStatementEntry[];
}

export interface CategorySuggestion {
  categoryId: string;
  source: 'history' | 'rule';
  confidence: 'high' | 'medium';
}

export interface DuplicateMatch {
  transactionId: string;
  reason: 'fitid' | 'exact_match';
}

export function normalizeForMatch(text: string): string {
  return (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Decodifica corretamente arquivos bancários brasileiros (especialmente Bradesco OFX/CSV),
 * que frequentemente usam ISO-8859-1 / Windows-1252 em vez de UTF-8.
 */
export function decodeStatementBuffer(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);

  // Checa BOM UTF-8
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }

  // Checa header OFX para charset explícito (ex: CHARSET:1252 ou CHARSET:ISO-8859-1)
  const asciiHeader = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(512, bytes.length)));
  if (/CHARSET\s*:\s*(1252|ISO-8859-1|NONE)/i.test(asciiHeader)) {
    try {
      return new TextDecoder('windows-1252').decode(bytes);
    } catch {
      return new TextDecoder('latin1').decode(bytes);
    }
  }

  // Tenta UTF-8 estrito primeiro; se houver byte inválido, faz fallback para Windows-1252
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('windows-1252').decode(bytes);
    } catch {
      return new TextDecoder('latin1').decode(bytes);
    }
  }
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function extractOfxTag(block: string, tagName: string): string | undefined {
  // Suporta tanto OFX 2.x (<TAG>valor</TAG>) quanto OFX 1.x SGML do Bradesco (<TAG>valor\n)
  const closedRegex = new RegExp(`<${tagName}>([^<]*)<\\/${tagName}>`, 'i');
  const closedMatch = block.match(closedRegex);
  if (closedMatch) {
    return decodeHtmlEntities(closedMatch[1]);
  }
  const openRegex = new RegExp(`<${tagName}>([^\\r\\n<]+)`, 'i');
  const openMatch = block.match(openRegex);
  if (openMatch) {
    return decodeHtmlEntities(openMatch[1]);
  }
  return undefined;
}

function parseOfxDate(raw?: string): { date: string; time: string } | null {
  if (!raw) return null;
  const digits = raw.replace(/[^0-9]/g, '');
  if (digits.length < 8) return null;
  const yyyy = digits.slice(0, 4);
  const mm = digits.slice(4, 6);
  const dd = digits.slice(6, 8);
  const hh = digits.length >= 10 ? digits.slice(8, 10) : '12';
  const min = digits.length >= 12 ? digits.slice(10, 12) : '00';

  const yearNum = Number(yyyy);
  const monthNum = Number(mm);
  const dayNum = Number(dd);
  if (yearNum < 2000 || yearNum > 2100 || monthNum < 1 || monthNum > 12 || dayNum < 1 || dayNum > 31) {
    return null;
  }

  const hhNum = Math.min(23, Math.max(0, Number(hh) || 0));
  const minNum = Math.min(59, Math.max(0, Number(min) || 0));
  return {
    date: `${yyyy}-${mm}-${dd}`,
    time: `${String(hhNum).padStart(2, '0')}:${String(minNum).padStart(2, '0')}`,
  };
}

function parseOfxAmount(raw?: string): number | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (!cleaned) return null;

  // OFX padrão usa ponto decimal, mas alguns bancos BR usam vírgula
  let normalized = cleaned;
  if (normalized.includes(',') && !normalized.includes('.')) {
    normalized = normalized.replace(',', '.');
  } else if (normalized.includes('.') && normalized.includes(',')) {
    if (normalized.lastIndexOf(',') > normalized.lastIndexOf('.')) {
      normalized = normalized.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = normalized.replace(/,/g, '');
    }
  }
  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

/**
 * Faz o parse de arquivos OFX 1.x (SGML — padrão Bradesco Net Empresa) e OFX 2.x (XML).
 */
export function parseOFX(content: string): ParsedBankStatement {
  const acctType = (extractOfxTag(content, 'ACCTTYPE') || '').toUpperCase();
  const acctId = extractOfxTag(content, 'ACCTID');
  const org = extractOfxTag(content, 'ORG');
  const dtStartRaw = extractOfxTag(content, 'DTSTART');
  const dtEndRaw = extractOfxTag(content, 'DTEND');
  const balAmtRaw = extractOfxTag(content, 'BALAMT');

  const accountHint: 'Corrente' | 'Poupança' | undefined =
    acctType === 'SAVINGS' ? 'Poupança' : acctType === 'CHECKING' ? 'Corrente' : undefined;

  // Extrai todos os blocos <STMTTRN>...</STMTTRN>
  const blocks: string[] = [];
  const blockRegex = /<STMTTRN>([\s\S]*?)<\/STMTTRN>/gi;
  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(content)) !== null) {
    blocks.push(match[1]);
  }

  // Fallback para OFX sem tag de fechamento </STMTTRN>
  if (blocks.length === 0 && /<STMTTRN>/i.test(content)) {
    const parts = content.split(/<STMTTRN>/i).slice(1);
    for (const part of parts) {
      const endIdx = part.search(/<\/BANKTRANLIST>|<LEDGERBAL>/i);
      blocks.push(endIdx >= 0 ? part.slice(0, endIdx) : part);
    }
  }

  const entries: ParsedStatementEntry[] = [];
  blocks.forEach((block, idx) => {
    const trnType = (extractOfxTag(block, 'TRNTYPE') || '').toUpperCase();
    const dtPosted = parseOfxDate(extractOfxTag(block, 'DTPOSTED'));
    const rawAmt = parseOfxAmount(extractOfxTag(block, 'TRNAMT'));
    const fitid = extractOfxTag(block, 'FITID');
    const memo = extractOfxTag(block, 'MEMO') || '';
    const name = extractOfxTag(block, 'NAME') || '';

    if (!dtPosted || rawAmt === null || Math.abs(rawAmt) < 0.005) return;

    let description = memo || name || 'Lançamento Bancário';
    if (name && memo && !normalizeForMatch(memo).includes(normalizeForMatch(name))) {
      description = `${name} - ${memo}`;
    }

    const normDesc = normalizeForMatch(description);
    if (normDesc === 'saldo anterior' || normDesc === 'saldo do dia' || normDesc === 'saldo final') {
      return;
    }

    let type: TransactionType = rawAmt < 0 ? 'expense' : 'income';
    if (rawAmt > 0 && (trnType === 'DEBIT' || trnType === 'PAYMENT' || trnType === 'FEE' || trnType === 'ATM')) {
      type = 'expense';
    }

    entries.push({
      tempId: `ofx-${idx}-${fitid || dtPosted.date}`,
      date: dtPosted.date,
      time: dtPosted.time,
      description,
      originalDescription: description,
      amount: Number(Math.abs(rawAmt).toFixed(2)),
      type,
      fitid: fitid || undefined,
    });
  });

  const ledgerBalance = parseOfxAmount(balAmtRaw);

  return {
    format: 'ofx',
    bankName: org || 'Banco',
    accountHint,
    accountNumber: acctId,
    startDate: parseOfxDate(dtStartRaw)?.date,
    endDate: parseOfxDate(dtEndRaw)?.date,
    ledgerBalance: ledgerBalance !== null ? ledgerBalance : undefined,
    entries,
  };
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parseBrDate(raw: string): string | null {
  const trimmed = (raw || '').trim();
  const brMatch = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{2,4})/);
  if (brMatch) {
    const dd = brMatch[1];
    const mm = brMatch[2];
    const yyyy = brMatch[3].length === 2 ? `20${brMatch[3]}` : brMatch[3];
    if (Number(mm) >= 1 && Number(mm) <= 12 && Number(dd) >= 1 && Number(dd) <= 31) {
      return `${yyyy}-${mm}-${dd}`;
    }
  }
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  }
  return null;
}

/**
 * Faz o parse de arquivos CSV do Bradesco Net Empresa e extratos CSV bancários brasileiros genéricos.
 */
export function parseCSVStatement(content: string): ParsedBankStatement {
  const lines = content
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  // Detecta se menciona Bradesco / Poupança nas linhas iniciais
  const topPreview = normalizeForMatch(lines.slice(0, 8).join(' '));
  const bankName = topPreview.includes('bradesco') ? 'Bradesco' : undefined;
  const accountHint: 'Corrente' | 'Poupança' | undefined = topPreview.includes('poupanca')
    ? 'Poupança'
    : topPreview.includes('corrente') || topPreview.includes('extrato mensal')
    ? 'Corrente'
    : undefined;

  // Encontra a linha de cabeçalho da tabela de lançamentos
  let headerIdx = -1;
  let delimiter = ';';
  let colDate = -1;
  let colDesc = -1;
  let colCredit = -1;
  let colDebit = -1;
  let colAmount = -1;
  let colDoc = -1;

  for (let i = 0; i < Math.min(lines.length, 30); i++) {
    const line = lines[i];
    const semiCount = (line.match(/;/g) || []).length;
    const commaCount = (line.match(/,/g) || []).length;
    const candidateDelim = semiCount >= commaCount ? ';' : ',';
    const cols = splitCsvLine(line, candidateDelim).map((c) => normalizeForMatch(c));

    const dateIdx = cols.findIndex((c) => c === 'data' || c.startsWith('data '));
    const descIdx = cols.findIndex(
      (c) =>
        c.includes('lancamento') ||
        c.includes('historico') ||
        c.includes('descricao') ||
        c.includes('discriminacao')
    );
    const credIdx = cols.findIndex((c) => c.includes('credito') || c.includes('entrada'));
    const debIdx = cols.findIndex((c) => c.includes('debito') || c.includes('saida'));
    const valIdx = cols.findIndex((c) => c === 'valor' || c.startsWith('valor '));

    if (dateIdx !== -1 && (descIdx !== -1 || credIdx !== -1 || debIdx !== -1 || valIdx !== -1)) {
      headerIdx = i;
      delimiter = candidateDelim;
      colDate = dateIdx;
      colDesc = descIdx !== -1 ? descIdx : dateIdx + 1;
      colCredit = credIdx;
      colDebit = debIdx;
      colAmount = valIdx;
      colDoc = cols.findIndex((c) => c.includes('dcto') || c.includes('docto') || c.includes('documento'));
      break;
    }
  }

  const entries: ParsedStatementEntry[] = [];
  if (headerIdx === -1) {
    return { format: 'csv', bankName, accountHint, entries };
  }

  let lastDate = '';

  for (let i = headerIdx + 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i], delimiter);
    const rawDate = cols[colDate] || '';
    const parsedDate = parseBrDate(rawDate);
    const rawDesc = (cols[colDesc] || '').replace(/\s+/g, ' ').trim();
    const normDesc = normalizeForMatch(rawDesc);

    // Ignora linhas de resumo/rodapé do Bradesco
    if (
      normDesc.startsWith('total') ||
      normDesc.startsWith('saldo anterior') ||
      normDesc.startsWith('saldo final') ||
      normDesc.startsWith('saldo do dia') ||
      normDesc.startsWith('os dados acima') ||
      normDesc.startsWith('ultimos lancamentos')
    ) {
      continue;
    }

    const creditVal = colCredit !== -1 && cols[colCredit] ? parseAmount(cols[colCredit]) : 0;
    const debitVal = colDebit !== -1 && cols[colDebit] ? parseAmount(cols[colDebit]) : 0;
    const singleVal = colAmount !== -1 && cols[colAmount] ? parseAmount(cols[colAmount]) : 0;

    const hasAmount =
      Math.abs(creditVal) >= 0.005 || Math.abs(debitVal) >= 0.005 || Math.abs(singleVal) >= 0.005;

    // Bradesco às vezes quebra detalhes do histórico (ex.: nome do pagador Pix) na linha de baixo sem data/valor
    if (!parsedDate && !hasAmount && rawDesc && entries.length > 0) {
      const prev = entries[entries.length - 1];
      prev.description = `${prev.description} — ${rawDesc}`;
      prev.originalDescription = prev.description;
      continue;
    }

    const effectiveDate = parsedDate || lastDate;
    if (!effectiveDate || !hasAmount) continue;
    lastDate = effectiveDate;

    let type: TransactionType = 'income';
    let amount = 0;

    if (colCredit !== -1 || colDebit !== -1) {
      if (Math.abs(debitVal) >= 0.005) {
        type = 'expense';
        amount = Math.abs(debitVal);
      } else {
        type = 'income';
        amount = Math.abs(creditVal);
      }
    } else {
      type = singleVal < 0 ? 'expense' : 'income';
      amount = Math.abs(singleVal);
    }

    const docStr = colDoc !== -1 && cols[colDoc] ? cols[colDoc].trim() : '';

    entries.push({
      tempId: `csv-${i}-${effectiveDate}-${amount}`,
      date: effectiveDate,
      time: '12:00',
      description: rawDesc || 'Lançamento Bancário',
      originalDescription: rawDesc || 'Lançamento Bancário',
      amount: Number(amount.toFixed(2)),
      type,
      fitid: docStr && docStr !== '0' ? `CSV-${effectiveDate}-${docStr}-${toCents(amount)}` : undefined,
    });
  }

  return {
    format: 'csv',
    bankName,
    accountHint,
    startDate: entries[0]?.date,
    endDate: entries[entries.length - 1]?.date,
    entries,
  };
}

/**
 * Auto-detecta se o arquivo é OFX ou CSV e faz o parse completo.
 */
export function parseBankStatement(fileName: string, buffer: ArrayBuffer): ParsedBankStatement {
  const content = decodeStatementBuffer(buffer);
  const lowerName = (fileName || '').toLowerCase();
  const looksLikeOfx =
    lowerName.endsWith('.ofx') ||
    /OFXHEADER|<OFX>|<STMTTRN>/i.test(content.slice(0, 1200));

  if (looksLikeOfx) {
    return parseOFX(content);
  }
  return parseCSVStatement(content);
}

const STOP_WORDS = new Set([
  'pix',
  'ted',
  'doc',
  'pagto',
  'pagamento',
  'debito',
  'credito',
  'transf',
  'transferencia',
  'enviado',
  'recebido',
  'bradesco',
  'banco',
  'conta',
  'eletron',
  'eletronico',
  'rem',
  'des',
  'para',
  'com',
  'sem',
  'ref',
  'ltda',
  'eireli',
  'me',
  'sa',
  'cnpj',
  'cpf',
]);

function extractMeaningfulTokens(text: string): string[] {
  return normalizeForMatch(text)
    .split(' ')
    .filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !STOP_WORDS.has(w));
}

const KEYWORD_CATEGORY_RULES: Array<{
  type: TransactionType;
  descKeywords: string[];
  categoryKeywords: string[];
}> = [
  {
    type: 'expense',
    descKeywords: ['baixa automatica poup', 'transf poup', 'aplicacao poup', 'aplic poup'],
    categoryKeywords: ['transferencia interna', 'baixa automatica poup', 'poupanca'],
  },
  {
    type: 'income',
    descKeywords: ['baixa automatica poup', 'resgate poup', 'transf poup'],
    categoryKeywords: ['transferencia interna', 'baixa automatica poup', 'poupanca'],
  },
  {
    type: 'income',
    descKeywords: ['rendimento', 'juros poup', 'cred rend'],
    categoryKeywords: ['rendimento'],
  },
  {
    type: 'expense',
    descKeywords: ['tarifa', 'cesta', 'pacote serv', 'manutencao conta', 'iof', 'anuidade', 'encargo'],
    categoryKeywords: ['tarifa bancaria', 'tarifas'],
  },
  {
    type: 'expense',
    descKeywords: ['neoenergia', 'celpe', 'cemig', 'enel', 'copel', 'cpfl', 'energisa', 'equatorial', 'coelba', 'energia eletrica', 'conta de luz'],
    categoryKeywords: ['luz', 'energia'],
  },
  {
    type: 'expense',
    descKeywords: ['compesa', 'sabesp', 'sanepar', 'copasa', 'embasa', 'cedae', 'caesb', 'agua e esgoto', 'conta de agua'],
    categoryKeywords: ['agua'],
  },
  {
    type: 'expense',
    descKeywords: ['vivo', 'claro', 'tim', 'brisanet', 'starlink', 'internet', 'fibra', 'telecom'],
    categoryKeywords: ['internet', 'telefon'],
  },
  {
    type: 'expense',
    descKeywords: ['contabil', 'contador', 'escritorio'],
    categoryKeywords: ['contabilidade'],
  },
  {
    type: 'expense',
    descKeywords: ['vigilancia', 'monitoramento', 'alarme', 'seguranca'],
    categoryKeywords: ['vigilancia', 'monitoramento'],
  },
  {
    type: 'expense',
    descKeywords: ['presbiterio', 'sinodo', 'ipb'],
    categoryKeywords: ['presbiterio', 'taxa'],
  },
  {
    type: 'expense',
    descKeywords: ['unimed', 'hapvida', 'amil', 'sulamerica', 'plano de saude'],
    categoryKeywords: ['plano de saude'],
  },
  {
    type: 'expense',
    descKeywords: ['darf', 'receita federal', 'gps', 'inss', 'fgts', 'tributo', 'iptu'],
    categoryKeywords: ['receita federal', 'tributo', 'inss', 'fgts'],
  },
  {
    type: 'expense',
    descKeywords: ['congrua', 'pastoral'],
    categoryKeywords: ['congrua'],
  },
  {
    type: 'expense',
    descKeywords: ['zelador', 'salario'],
    categoryKeywords: ['salario zelador', 'salario'],
  },
  {
    type: 'income',
    descKeywords: ['dizimo'],
    categoryKeywords: ['dizimo'],
  },
  {
    type: 'income',
    descKeywords: ['oferta'],
    categoryKeywords: ['oferta'],
  },
];

/**
 * Sugere automaticamente a categoria mais provável combinando:
 * 1) Histórico real de lançamentos anteriores da igreja;
 * 2) Regras bancárias brasileiras (Bradesco + tesouraria).
 */
export function suggestCategoryForEntry(
  entry: Pick<ParsedStatementEntry, 'description' | 'type'>,
  categories: Category[],
  historicalTransactions: Transaction[]
): CategorySuggestion | null {
  const validCats = categories.filter((c) => c.type === entry.type);
  const parentIds = new Set(validCats.map((c) => c.parent_id).filter(Boolean));
  // Preferir subcategorias folha (como o formulário de lançamentos exige)
  const leafCats = validCats.filter((c) => !(!c.parent_id && parentIds.has(c.id)));
  const pool = leafCats.length > 0 ? leafCats : validCats;
  const poolIds = new Set(pool.map((c) => c.id));

  const normEntryDesc = normalizeForMatch(entry.description);
  const entryTokens = extractMeaningfulTokens(entry.description);

  // 1. Tenta aprender com o histórico real da igreja
  if (entryTokens.length > 0) {
    const scoreByCat = new Map<string, number>();

    for (const tx of historicalTransactions) {
      if (tx.type !== entry.type || !tx.category_id || !poolIds.has(tx.category_id)) continue;
      const normTxDesc = normalizeForMatch(tx.description || '');
      if (!normTxDesc) continue;

      if (normTxDesc === normEntryDesc) {
        scoreByCat.set(tx.category_id, (scoreByCat.get(tx.category_id) || 0) + 10);
        continue;
      }

      const txTokens = extractMeaningfulTokens(tx.description || '');
      if (txTokens.length === 0) continue;

      let overlap = 0;
      for (const t of entryTokens) {
        if (txTokens.some((tt) => tt === t || (t.length >= 5 && (tt.includes(t) || t.includes(tt))))) {
          overlap++;
        }
      }

      if (overlap >= 2 || (overlap === 1 && entryTokens.length <= 2)) {
        scoreByCat.set(tx.category_id, (scoreByCat.get(tx.category_id) || 0) + overlap * 2);
      }
    }

    let bestCatId = '';
    let bestScore = 0;
    for (const [catId, score] of scoreByCat.entries()) {
      if (score > bestScore) {
        bestScore = score;
        bestCatId = catId;
      }
    }

    if (bestCatId && bestScore >= 4) {
      return {
        categoryId: bestCatId,
        source: 'history',
        confidence: bestScore >= 8 ? 'high' : 'medium',
      };
    }
  }

  // 2. Regras bancárias brasileiras (Bradesco + categorias comuns de igreja)
  for (const rule of KEYWORD_CATEGORY_RULES) {
    if (rule.type !== entry.type) continue;
    const matchedDesc = rule.descKeywords.some((kw) => normEntryDesc.includes(kw));
    if (!matchedDesc) continue;

    const matchedCat = pool.find((cat) => {
      const normCatName = normalizeForMatch(cat.name);
      return rule.categoryKeywords.some((ckw) => normCatName.includes(ckw));
    });

    if (matchedCat) {
      return {
        categoryId: matchedCat.id,
        source: 'rule',
        confidence: 'medium',
      };
    }
  }

  return null;
}

/**
 * Detecta se um lançamento do extrato já existe no sistema (evita importação duplicada).
 */
export function detectDuplicateTransaction(
  entry: Pick<ParsedStatementEntry, 'date' | 'amount' | 'type' | 'fitid' | 'description'>,
  account: 'Corrente' | 'Poupança',
  existingTransactions: Transaction[]
): DuplicateMatch | null {
  const entryCents = toCents(entry.amount);

  if (entry.fitid) {
    const marker = `[ofx:${entry.fitid.toLowerCase()}]`;
    const byFitId = existingTransactions.find((tx) =>
      (tx.observation || '').toLowerCase().includes(marker)
    );
    if (byFitId) {
      return { transactionId: byFitId.id, reason: 'fitid' };
    }
  }

  // Match por mesma data + mesmo valor em centavos + mesmo tipo + mesma conta
  const byExact = existingTransactions.find(
    (tx) =>
      tx.date === entry.date &&
      tx.type === entry.type &&
      (tx.account || 'Corrente') === account &&
      toCents(tx.amount) === entryCents
  );

  if (byExact) {
    return { transactionId: byExact.id, reason: 'exact_match' };
  }

  return null;
}
