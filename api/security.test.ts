import { describe, it, expect } from 'vitest';
import {
  isSafeHttpUrl,
  isSafeAttachmentValue,
  extractStoragePathsFromValue,
  isAllowedCsrfRequest,
} from './index';

describe('api/security helpers', () => {
  describe('isSafeHttpUrl & isSafeAttachmentValue', () => {
    it('aceita URLs https válidas, localhost em dev e arrays JSON de URLs seguras', () => {
      expect(isSafeHttpUrl('https://proj.supabase.co/storage/v1/object/public/attachments/recibo.pdf')).toBe(true);
      expect(isSafeHttpUrl('http://localhost:3000/arquivo.png')).toBe(true);
      expect(isSafeAttachmentValue(null)).toBe(true);
      expect(isSafeAttachmentValue('')).toBe(true);
      expect(
        isSafeAttachmentValue(
          JSON.stringify([
            'https://proj.supabase.co/storage/v1/object/public/attachments/a.jpg',
            'https://proj.supabase.co/storage/v1/object/public/attachments/b.pdf',
          ])
        )
      ).toBe(true);
    });

    it('bloqueia esquemas perigosos (javascript:, data:, http externo) e JSON malformado', () => {
      expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
      expect(isSafeHttpUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
      expect(isSafeHttpUrl('http://evil.example.com/file.pdf')).toBe(false);
      expect(isSafeAttachmentValue('javascript:alert(1)')).toBe(false);
      expect(isSafeAttachmentValue('["https://ok.com/a.jpg", "javascript:alert(1)"]')).toBe(false);
      expect(isSafeAttachmentValue('[json-quebrado')).toBe(false);
    });
  });

  describe('extractStoragePathsFromValue', () => {
    it('extrai apenas caminhos internos do bucket attachments e descarta URLs externas ou traversal', () => {
      const url1 = 'https://xyz.supabase.co/storage/v1/object/public/attachments/offerings/2026/6/foto%201.jpg?t=123';
      const url2 = 'https://xyz.supabase.co/storage/v1/object/public/attachments/transactions/2026/recibo.pdf';
      const external = 'https://outro-site.com/comprovante.pdf';
      const traversal = 'https://xyz.supabase.co/storage/v1/object/public/attachments/../secret.env';

      expect(extractStoragePathsFromValue(url1)).toEqual(['offerings/2026/6/foto 1.jpg']);
      expect(extractStoragePathsFromValue(JSON.stringify([url1, url2, external, traversal]))).toEqual([
        'offerings/2026/6/foto 1.jpg',
        'transactions/2026/recibo.pdf',
      ]);
      expect(extractStoragePathsFromValue(null)).toEqual([]);
    });
  });

  describe('isAllowedCsrfRequest', () => {
    it('permite métodos de leitura (GET/HEAD) e requisições com Bearer explícito', () => {
      expect(
        isAllowedCsrfRequest({
          method: 'GET',
          headers: { cookie: 'church_auth=abc', origin: 'https://evil.com', host: 'tesouraria.vercel.app' },
        })
      ).toBe(true);

      expect(
        isAllowedCsrfRequest({
          method: 'POST',
          headers: { authorization: 'Bearer token123', origin: 'https://evil.com', host: 'tesouraria.vercel.app' },
        })
      ).toBe(true);
    });

    it('permite mutação com cookie quando Origin/Referer corresponde ao Host ou em localhost', () => {
      expect(
        isAllowedCsrfRequest({
          method: 'POST',
          headers: {
            cookie: 'church_auth=jwt',
            origin: 'https://tesouraria.vercel.app',
            host: 'tesouraria.vercel.app',
          },
        })
      ).toBe(true);

      expect(
        isAllowedCsrfRequest({
          method: 'DELETE',
          headers: {
            cookie: 'church_auth=jwt',
            origin: 'http://localhost:3000',
            host: 'localhost:3001',
          },
        })
      ).toBe(true);
    });

    it('bloqueia mutação cross-site autenticada por cookie e exige X-Requested-With sem Origin/Referer', () => {
      expect(
        isAllowedCsrfRequest({
          method: 'POST',
          headers: {
            cookie: 'church_auth=jwt',
            origin: 'https://attacker.example',
            host: 'tesouraria.vercel.app',
          },
        })
      ).toBe(false);

      expect(
        isAllowedCsrfRequest({
          method: 'PUT',
          headers: {
            cookie: 'church_auth=jwt',
            host: 'tesouraria.vercel.app',
          },
        })
      ).toBe(false);

      expect(
        isAllowedCsrfRequest({
          method: 'PUT',
          headers: {
            cookie: 'church_auth=jwt',
            host: 'tesouraria.vercel.app',
            'x-requested-with': 'XMLHttpRequest',
          },
        })
      ).toBe(true);
    });
  });
});
