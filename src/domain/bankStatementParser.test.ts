import { describe, it, expect } from 'vitest';
import {
  parseOFX,
  parseCSVStatement,
  suggestCategoryForEntry,
  detectDuplicateTransaction,
} from './bankStatementParser';
import { Category, Transaction } from '../types';

const SAMPLE_BRADESCO_OFX = `OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:1252
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE

<OFX>
<BANKMSGSRSV1>
<STMTTRNRS>
<STMTRS>
<CURDEF>BRL
<BANKACCTFROM>
<BANKID>237
<ACCTID>0012345-6
<ACCTTYPE>CHECKING
</BANKACCTFROM>
<BANKTRANLIST>
<DTSTART>20261101000000[-3:GMT]
<DTEND>20261130235959[-3:GMT]
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20261105120000[-3:GMT]
<TRNAMT>-412.50
<FITID>202611050001
<MEMO>PAGTO CONTA NEOENERGIA CELPE
</STMTTRN>
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20261110103000[-3:GMT]
<TRNAMT>1250.00
<FITID>202611100002
<MEMO>PIX RECEBIDO DIZIMO JOAO SILVA
</STMTTRN>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20261115120000[-3:GMT]
<TRNAMT>-39.90
<FITID>202611150003
<MEMO>TARIFA CESTA EMPRESARIAL
</STMTTRN>
</BANKTRANLIST>
<LEDGERBAL>
<BALAMT>5844.44
<DTASOF>20261130
</LEDGERBAL>
</STMTRS>
</STMTTRNRS>
</BANKMSGSRSV1>
</OFX>`;

const SAMPLE_BRADESCO_CSV = `Extrato Mensal - Bradesco Net Empresa
Agência: 3202 | Conta Corrente: 12345-6
Data;Lançamento;Dcto.;Crédito (R$);Débito (R$);Saldo (R$)
01/11/2026;SALDO ANTERIOR;;;;5.000,00
05/11/2026;PAGTO ELETRON COBRANCA;12345;;-412,50;4.587,50
;NEOENERGIA PERNAMBUCO;;;;
10/11/2026;TRANSFERENCIA PIX REM;99881;1.250,00;;5.837,50
;JOAO DA SILVA;;;;
;Total;;1.250,00;-412,50;5.837,50
`;

describe('bankStatementParser (Bradesco OFX & CSV)', () => {
  it('faz parse de OFX SGML do Bradesco com datas, valores, FITID e saldo', () => {
    const parsed = parseOFX(SAMPLE_BRADESCO_OFX);
    expect(parsed.format).toBe('ofx');
    expect(parsed.accountHint).toBe('Corrente');
    expect(parsed.ledgerBalance).toBe(5844.44);
    expect(parsed.entries).toHaveLength(3);

    expect(parsed.entries[0]).toMatchObject({
      date: '2026-11-05',
      amount: 412.5,
      type: 'expense',
      fitid: '202611050001',
    });
    expect(parsed.entries[1]).toMatchObject({
      date: '2026-11-10',
      amount: 1250,
      type: 'income',
      fitid: '202611100002',
    });
  });

  it('faz parse de CSV do Bradesco ignorando saldo anterior/total e juntando complemento de histórico', () => {
    const parsed = parseCSVStatement(SAMPLE_BRADESCO_CSV);
    expect(parsed.format).toBe('csv');
    expect(parsed.bankName).toBe('Bradesco');
    expect(parsed.entries).toHaveLength(2);
    expect(parsed.entries[0].date).toBe('2026-11-05');
    expect(parsed.entries[0].type).toBe('expense');
    expect(parsed.entries[0].amount).toBe(412.5);
    expect(parsed.entries[0].description).toContain('NEOENERGIA PERNAMBUCO');
    expect(parsed.entries[1].type).toBe('income');
    expect(parsed.entries[1].amount).toBe(1250);
    expect(parsed.entries[1].description).toContain('JOAO DA SILVA');
  });

  it('sugere categoria automaticamente por regras e pelo histórico da igreja', () => {
    const categories: Category[] = [
      { id: 'p1', name: 'CONSUMO', type: 'expense', organization_id: 'org' },
      { id: 'c_luz', name: 'Luz', type: 'expense', parent_id: 'p1', organization_id: 'org' },
      { id: 'c_tar', name: 'Tarifa Bancária', type: 'expense', organization_id: 'org' },
      { id: 'c_cont', name: 'Escritório de Contabilidade', type: 'expense', organization_id: 'org' },
    ];
    const history: Transaction[] = [
      {
        id: 't1',
        date: '2026-10-10',
        time: '10:00',
        description: 'PIX ALFA CONTABILIDADE LTDA',
        amount: 600,
        type: 'expense',
        status: 'completed',
        category_id: 'c_cont',
        organization_id: 'org',
        created_at: '',
        account: 'Corrente',
      },
    ];

    const s1 = suggestCategoryForEntry({ description: 'PAGTO CONTA NEOENERGIA CELPE', type: 'expense' }, categories, history);
    expect(s1?.categoryId).toBe('c_luz');

    const s2 = suggestCategoryForEntry({ description: 'TARIFA CESTA EMPRESARIAL', type: 'expense' }, categories, history);
    expect(s2?.categoryId).toBe('c_tar');

    const s3 = suggestCategoryForEntry({ description: 'PIX ALFA CONTABILIDADE LTDA', type: 'expense' }, categories, history);
    expect(s3?.categoryId).toBe('c_cont');
    expect(s3?.source).toBe('history');
  });

  it('detecta lançamentos duplicados por FITID e por data/valor/tipo/conta', () => {
    const existing: Transaction[] = [
      {
        id: 'tx-1',
        date: '2026-11-05',
        time: '12:00',
        description: 'Conta de Luz',
        amount: 412.5,
        type: 'expense',
        status: 'completed',
        category_id: 'c_luz',
        organization_id: 'org',
        created_at: '',
        account: 'Corrente',
        observation: '[OFX:202611050001]',
      },
    ];

    const dupByFit = detectDuplicateTransaction(
      { date: '2026-11-06', amount: 412.5, type: 'expense', fitid: '202611050001', description: 'Luz' },
      'Corrente',
      existing
    );
    expect(dupByFit?.reason).toBe('fitid');

    const dupByExact = detectDuplicateTransaction(
      { date: '2026-11-05', amount: 412.5, type: 'expense', description: 'Luz' },
      'Corrente',
      existing
    );
    expect(dupByExact?.reason).toBe('exact_match');
  });
});
