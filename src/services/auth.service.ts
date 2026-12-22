import { Injectable, OnDestroy, signal, computed, inject } from '@angular/core';
import { SupabaseService } from './supabase.service';

import { UserRole } from '../models';

export type { UserRole };

@Injectable({
  providedIn: 'root'
})
export class AuthService implements OnDestroy {
  private supabase: SupabaseService = (() => {
    try {
      return inject(SupabaseService);
    } catch {
      return {} as any;
    }
  })();

  private authSubscription: { unsubscribe: () => void } | null = null;
  private authStateChangedSeen = false;

  private readonly MAX_FAILED_ADMIN_ATTEMPTS = 5;
  private readonly ADMIN_LOCKOUT_MS = 5 * 60 * 1000;
  private failedAdminAttempts = 0;
  private adminLockedUntilMs = 0;
  readonly adminLockoutUntil = signal<number>(0);

  readonly user = signal<any | null>(null);
  readonly firebaseUser = computed(() => this.user());
  readonly isAuthLoading = signal<boolean>(false);

  private isViewerLinkFromUrl(): boolean {
    if (typeof window === 'undefined' || !window.location?.search) {
      return false;
    }
    try {
      const params = new URLSearchParams(window.location.search);
      const mode = (params.get('modo') || params.get('mode') || '').trim().toLowerCase();
      return mode === 'visualizador' || mode === 'vis' || mode === 'viewer' || mode === 'readonly';
    } catch {
      return false;
    }
  }

  // Verdadeiro quando aberto via link dedicado (?modo=visualizador)
  readonly isViewerLockedByLink = signal<boolean>(this.isViewerLinkFromUrl());

  // Inicia como 'VIS' via link dedicado, ou 'TEC' por padrão
  private getInitialRole(): UserRole {
    return this.isViewerLockedByLink() ? 'VIS' : 'TEC';
  }

  // Estado do papel atual
  currentUserRole = signal<UserRole>(this.getInitialRole());

  // Computed helpers para usar nos templates
  isAdmin = computed(() => this.currentUserRole() === 'ADM');
  isTech = computed(() => this.currentUserRole() === 'TEC');
  isViewer = computed(() => this.currentUserRole() === 'VIS');

  // Regras de Negócio:
  // Administradores: podem configurar despesas, faturas, consumo da concessionária e gerenciar lojas
  // Técnicos: preenchem apenas as leituras dos hidrômetros/medidores em campo
  // Visualizadores (VIS): modo apenas visualização
  canEditReadings = computed(() => this.isAdmin() || this.isTech());
  canManageStores = computed(() => this.isAdmin());
  canConfigureBill = computed(() => this.isAdmin());
  canImport = computed(() => this.isAdmin());

  constructor() {
    this.initAuthListener();
  }

  private isAllowedAdminUser(u: any): boolean {
    if (!u) return false;
    if (u.app_metadata?.role === 'ADM' || u.app_metadata?.role === 'admin') {
      return true;
    }
    const email = typeof u.email === 'string' ? u.email.trim().toLowerCase() : '';
    if (!email) return false;

    if (typeof window !== 'undefined') {
      const rawAllowed = (window as any).__env?.ADMIN_EMAILS;
      if (typeof rawAllowed === 'string' && rawAllowed.trim().length > 0) {
        const allowlist = rawAllowed
          .split(',')
          .map((e: string) => e.trim().toLowerCase())
          .filter(Boolean);
        return allowlist.includes(email);
      }
    }
    return false;
  }

  private initAuthListener() {
    if (typeof this.supabase?.getClient !== 'function') return;
    try {
      const client = this.supabase.getClient();
      if (!client?.auth) return;

      const subResult = client.auth.onAuthStateChange((event, session) => {
        this.authStateChangedSeen = true;
        const u = session?.user || null;
        this.user.set(u);
        if (event === 'SIGNED_IN' && this.isAllowedAdminUser(u)) {
          this.setRole('ADM');
        } else if (event === 'SIGNED_OUT') {
          this.setRole('TEC');
        }
      });
      this.authSubscription = subResult?.data?.subscription ?? null;

      client.auth.getSession().then(({ data: { session } }) => {
        if (!this.authStateChangedSeen && session?.user) {
          this.user.set(session.user);
        }
      }).catch(() => { });
    } catch (err) {
      console.warn('Erro ao inicializar listener de autenticação:', err);
    }
  }

  ngOnDestroy(): void {
    try {
      this.authSubscription?.unsubscribe();
    } catch {}
    this.authSubscription = null;
  }

  async loginWithGoogle(): Promise<void> {
    this.isAuthLoading.set(true);
    try {
      const client = this.supabase.getClient();
      await client.auth.signInWithOAuth({ provider: 'google' });
    } catch (error: any) {
      console.error('Erro no login com Google:', error);
      throw error;
    } finally {
      this.isAuthLoading.set(false);
    }
  }

  async logout(): Promise<void> {
    this.isAuthLoading.set(true);
    try {
      const client = this.supabase.getClient();
      await client.auth.signOut();
    } catch (error) {
      console.error('Erro ao sair:', error);
    } finally {
      this.user.set(null);
      this.setRole('TEC');
      this.isAuthLoading.set(false);
    }
  }

  setRole(role: UserRole) {
    if (this.isViewerLockedByLink() && role !== 'VIS') {
      this.currentUserRole.set('VIS');
      return;
    }
    this.currentUserRole.set(role);
  }

  private getAdminPassword(): string {
    if (typeof window !== 'undefined') {
      const envPassword = (window as any).__env?.ADMIN_PASSWORD;
      if (typeof envPassword === 'string' && envPassword.length > 0) {
        return envPassword;
      }
      const hostname = String(window.location?.hostname || '').trim().toLowerCase();
      if (!hostname || hostname === 'localhost' || hostname === '127.0.0.1') {
        return 'admin123';
      }
      return '';
    }
    return 'admin123';
  }

  isAdminPasswordConfigured(): boolean {
    return this.getAdminPassword().length > 0;
  }

  isAdminLoginLocked(): boolean {
    const now = Date.now();
    if (this.adminLockedUntilMs > now) {
      return true;
    }
    if (this.adminLockedUntilMs > 0 && now >= this.adminLockedUntilMs) {
      this.adminLockedUntilMs = 0;
      this.failedAdminAttempts = 0;
      this.adminLockoutUntil.set(0);
    }
    return false;
  }

  getAdminLockRemainingSeconds(): number {
    if (!this.isAdminLoginLocked()) return 0;
    return Math.max(0, Math.ceil((this.adminLockedUntilMs - Date.now()) / 1000));
  }

  validateAdminPassword(password: string): boolean {
    const now = Date.now();
    if (this.isAdminLoginLocked()) {
      return false;
    }

    const expectedPassword = this.getAdminPassword();
    if (!expectedPassword) {
      return false;
    }

    const isValid = typeof password === 'string' && password === expectedPassword;
    if (isValid) {
      this.failedAdminAttempts = 0;
      this.adminLockedUntilMs = 0;
      this.adminLockoutUntil.set(0);
      return true;
    }

    this.failedAdminAttempts += 1;
    if (this.failedAdminAttempts >= this.MAX_FAILED_ADMIN_ATTEMPTS) {
      this.adminLockedUntilMs = now + this.ADMIN_LOCKOUT_MS;
      this.adminLockoutUntil.set(this.adminLockedUntilMs);
    }
    return false;
  }

  getRoleLabel(role: UserRole) {
    switch (role) {
      case 'ADM': return 'Administrador';
      case 'TEC': return 'Técnico';
      case 'VIS': return 'Visualizador';
    }
  }
}
