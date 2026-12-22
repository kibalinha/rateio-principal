import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AuthService } from './auth.service';

describe('AuthService - ADMIN_PASSWORD e Proteção Contra Força Bruta', () => {
  let service: AuthService;
  const originalWindow = (globalThis as any).window;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-18T12:00:00.000Z'));
    (globalThis as any).window = {};
    service = new AuthService();
  });

  afterEach(() => {
    vi.useRealTimers();
    (globalThis as any).window = originalWindow;
  });

  it('deve usar fallback "admin123" quando window.__env.ADMIN_PASSWORD não estiver definido', () => {
    expect(service.validateAdminPassword('admin123')).toBe(true);
    expect(service.validateAdminPassword('errada')).toBe(false);
  });

  it('deve priorizar window.__env.ADMIN_PASSWORD quando configurado', () => {
    (globalThis as any).window = {
      __env: {
        ADMIN_PASSWORD: 'super-secret-password'
      }
    };

    expect(service.validateAdminPassword('admin123')).toBe(false);
    expect(service.validateAdminPassword('super-secret-password')).toBe(true);
  });

  it('deve rejeitar "admin123" em host de produção (ex: rateio.vercel.app) quando ADMIN_PASSWORD não estiver definido', () => {
    (globalThis as any).window = {
      location: { hostname: 'rateio.vercel.app' },
      __env: {}
    };

    expect(service.validateAdminPassword('admin123')).toBe(false);
    expect(service.validateAdminPassword('')).toBe(false);
  });

  it('deve bloquear temporariamente após 5 tentativas inválidas seguidas e rejeitar até a senha correta durante o bloqueio', () => {
    for (let i = 0; i < 4; i++) {
      expect(service.validateAdminPassword('wrong')).toBe(false);
      expect(service.isAdminLoginLocked()).toBe(false);
    }

    // 5ª tentativa inválida ativa o bloqueio
    expect(service.validateAdminPassword('wrong')).toBe(false);
    expect(service.isAdminLoginLocked()).toBe(true);
    expect(service.getAdminLockRemainingSeconds()).toBeGreaterThan(0);

    // Durante o bloqueio, mesmo a senha correta deve ser rejeitada
    expect(service.validateAdminPassword('admin123')).toBe(false);

    // Após expirar o tempo de bloqueio (5 minutos), deve aceitar a senha correta novamente
    vi.advanceTimersByTime(5 * 60 * 1000 + 1);
    expect(service.isAdminLoginLocked()).toBe(false);
    expect(service.validateAdminPassword('admin123')).toBe(true);
  });

  it('deve zerar o contador de falhas se uma tentativa válida ocorrer antes da 5ª falha', () => {
    for (let i = 0; i < 4; i++) {
      expect(service.validateAdminPassword('wrong')).toBe(false);
    }
    expect(service.validateAdminPassword('admin123')).toBe(true);
    expect(service.isAdminLoginLocked()).toBe(false);

    // Precisa de 5 novas tentativas inválidas seguidas para bloquear
    for (let i = 0; i < 4; i++) {
      expect(service.validateAdminPassword('wrong')).toBe(false);
      expect(service.isAdminLoginLocked()).toBe(false);
    }
  });

  it('não deve promover e-mails arbitrários contendo "admin" no nome (ex: badminton@gmail.com)', async () => {
    let authCb: ((event: string, session: any) => void) | null = null;
    const unsubscribeMock = vi.fn();

    const authSvc = new AuthService();
    (authSvc as any).supabase = {
      getClient: () => ({
        auth: {
          getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
          onAuthStateChange: vi.fn((cb: any) => {
            authCb = cb;
            return { data: { subscription: { unsubscribe: unsubscribeMock } } };
          }),
          signOut: vi.fn().mockRejectedValue(new Error('network error'))
        }
      })
    };
    (authSvc as any).initAuthListener();

    authCb!('SIGNED_IN', { user: { email: 'badminton@gmail.com' } });
    expect(authSvc.currentUserRole()).toBe('TEC');

    authCb!('SIGNED_IN', { user: { email: 'attacker+admin@evil.com' } });
    expect(authSvc.currentUserRole()).toBe('TEC');

    authCb!('SIGNED_IN', { user: { email: 'herrypotterluizfelipe95@gmail.com' } });
    expect(authSvc.currentUserRole()).toBe('TEC');

    (globalThis as any).window = {
      __env: { ADMIN_EMAILS: 'allowlisted@shopping.com, outro@shopping.com' }
    };
    authCb!('SIGNED_IN', { user: { email: 'ALLOWLISTED@shopping.com' } });
    expect(authSvc.currentUserRole()).toBe('ADM');
    authSvc.setRole('TEC');
    (globalThis as any).window = {};

    authCb!('SIGNED_IN', { user: { email: 'gestor@shopping.com', app_metadata: { role: 'ADM' } } });
    expect(authSvc.currentUserRole()).toBe('ADM');

    // logout deve resetar usuário e role mesmo quando signOut falha
    await authSvc.logout();
    expect(authSvc.user()).toBeNull();
    expect(authSvc.currentUserRole()).toBe('TEC');

    authSvc.ngOnDestroy();
    expect(unsubscribeMock).toHaveBeenCalledTimes(1);
  });

  it('deve iniciar travado em VIS quando aberto via link ?modo=visualizador', () => {
    (globalThis as any).window = {
      location: { hostname: 'rateio.vercel.app', search: '?modo=visualizador' },
      __env: {}
    };

    const viewerSvc = new AuthService();
    expect(viewerSvc.isViewerLockedByLink()).toBe(true);
    expect(viewerSvc.currentUserRole()).toBe('VIS');

    viewerSvc.setRole('ADM');
    expect(viewerSvc.currentUserRole()).toBe('VIS');

    viewerSvc.setRole('TEC');
    expect(viewerSvc.currentUserRole()).toBe('VIS');
  });
});
