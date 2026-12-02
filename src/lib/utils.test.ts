import { describe, it, expect } from 'vitest';
import { parseAmount, formatDate, formatCurrency } from './utils';

describe('lib/utils', () => {
  describe('parseAmount', () => {
    it('interpreta números nativos corretamente', () => {
      expect(parseAmount(1234.56)).toBe(1234.56);
      expect(parseAmount(0)).toBe(0);
    });

    it('interpreta formato monetário brasileiro (milhar com ponto e decimal com vírgula)', () => {
      expect(parseAmount('1.234,56')).toBe(1234.56);
      expect(parseAmount('334.927,34')).toBe(334927.34);
      expect(parseAmount('50,75')).toBe(50.75);
    });

    it('interpreta valores vazios ou inválidos como 0', () => {
      expect(parseAmount('')).toBe(0);
      expect(parseAmount(null)).toBe(0);
      expect(parseAmount(undefined)).toBe(0);
      expect(parseAmount('abc')).toBe(0);
    });
  });

  describe('formatDate', () => {
    it('formata YYYY-MM-DD para DD/MM/YYYY sem deslocamento de timezone', () => {
      expect(formatDate('2026-11-01')).toBe('01/11/2026');
      expect(formatDate('2025-12-31')).toBe('31/12/2025');
      expect(formatDate('')).toBe('-');
    });
  });

  describe('formatCurrency', () => {
    it('formata valores em reais (BRL)', () => {
      const formatted = formatCurrency(1234.56);
      expect(formatted).toContain('1.234,56');
      expect(formatted).toContain('R$');
    });
  });
});
