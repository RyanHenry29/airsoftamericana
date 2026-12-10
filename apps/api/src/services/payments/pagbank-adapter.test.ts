import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PagBankAdapter } from './pagbank-adapter.js';

describe('PagBankAdapter', () => {
  let adapter: PagBankAdapter;

  beforeEach(() => {
    adapter = new PagBankAdapter({
      accountId: 'test-account-id',
      token: 'test-token',
      environment: 'sandbox',
    });
    vi.restoreAllMocks();
  });

  it('should be configured with valid credentials', () => {
    expect(adapter.isConfigured()).toBe(true);
  });

  it('should not be configured without credentials', () => {
    const unconfigured = new PagBankAdapter({
      accountId: '',
      token: '',
    });
    expect(unconfigured.isConfigured()).toBe(false);
  });

  it('should support pix, cartao, and boleto', () => {
    expect(adapter.supportsMethod('pix')).toBe(true);
    expect(adapter.supportsMethod('cartao')).toBe(true);
    expect(adapter.supportsMethod('boleto')).toBe(true);
    expect(adapter.supportsMethod('crypto')).toBe(false);
  });

  it('should map PagBank status to internal status', () => {
    // Access private method via type assertion
    const mapStatus = (adapter as unknown as { mapStatus: (status: string) => string }).mapStatus.bind(adapter);
    
    expect(mapStatus('captured')).toBe('aprovado');
    expect(mapStatus('authorized')).toBe('autorizado');
    expect(mapStatus('cancelled')).toBe('recusado');
    expect(mapStatus('expired')).toBe('expirado');
    expect(mapStatus('refunded')).toBe('estornado');
  });

  it('should generate valid webhook signature', () => {
    const rawBody = JSON.stringify({ event: 'transaction.captured', data: { id: '123' } });
    const signature = (adapter as { verifyWebhookSignature: (rawBody: string, sig?: string) => boolean })
      .verifyWebhookSignature(rawBody, 'wrong-signature');
    expect(signature).toBe(false);
  });
});

describe('GenericPaymentAdapter', () => {
  it('should be created with valid configuration', () => {
    // Future tests for generic adapter
  });
});