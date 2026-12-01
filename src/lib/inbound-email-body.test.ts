import { describe, expect, it } from 'vitest';
import { toInboundEmailBody } from './inbound-email-body';

describe('toInboundEmailBody', () => {
  it('reads what inbound_email_body returns', () => {
    expect(
      toInboundEmailBody({
        from: 'notificaciones@banco.example',
        subject: 'Consumo aprobado',
        receivedAt: '2026-12-01T14:00:00+00:00',
        text: 'Hola\nConsumo por DOP 1,250.00',
      }),
    ).toEqual({
      from: 'notificaciones@banco.example',
      subject: 'Consumo aprobado',
      receivedAt: '2026-12-01T14:00:00+00:00',
      text: 'Hola\nConsumo por DOP 1,250.00',
    });
  });

  it('keeps "no text" as null (security notice or older email), and an empty text too', () => {
    expect(toInboundEmailBody({ from: 'a@b.c', subject: 's', receivedAt: null, text: null }).text).toBeNull();
    expect(toInboundEmailBody({ from: 'a@b.c', subject: 's', receivedAt: null, text: '   \n ' }).text).toBeNull();
  });

  it('never trusts the shape: missing or wrong fields become null', () => {
    expect(toInboundEmailBody(null)).toEqual({ from: null, subject: null, receivedAt: null, text: null });
    expect(toInboundEmailBody({ from: 3, subject: ['x'], text: { html: '<b>' } })).toEqual({
      from: null,
      subject: null,
      receivedAt: null,
      text: null,
    });
  });
});
