import { Injectable, OnDestroy, signal } from '@angular/core';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

@Injectable({
  providedIn: 'root'
})
export class PwaService implements OnDestroy {
  private deferredPrompt: BeforeInstallPromptEvent | null = null;
  private bannerTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly onBeforeInstallPrompt = (e: Event) => {
    e.preventDefault();
    this.deferredPrompt = e as BeforeInstallPromptEvent;
    this.isInstallable.set(true);

    // Se for mobile e não estiver instalado, exibe automaticamente a pergunta de instalação
    if (!this.isInstalled() && !this.wasRecentlyDismissed()) {
      this.scheduleBanner(1200);
    }
  };
  private readonly onAppInstalled = () => {
    this.isInstalled.set(true);
    this.isInstallable.set(false);
    this.showInstallBanner.set(false);
    this.deferredPrompt = null;
  };

  readonly isInstallable = signal<boolean>(false);
  readonly isInstalled = signal<boolean>(false);
  readonly isIOS = signal<boolean>(false);
  readonly isMobile = signal<boolean>(false);
  readonly showInstallBanner = signal<boolean>(false);
  readonly showIOSInstructions = signal<boolean>(false);

  constructor() {
    this.initPWA();
  }

  private scheduleBanner(delayMs: number) {
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
    this.bannerTimer = setTimeout(() => {
      this.bannerTimer = null;
      this.showInstallBanner.set(true);
    }, delayMs);
  }

  private initPWA() {
    if (typeof window === 'undefined') return;

    // Detecta se já está instalado e rodando em modo standalone (PWA instalado)
    const isStandalone =
      window.matchMedia?.('(display-mode: standalone)')?.matches ||
      (window.navigator as any).standalone === true;
    this.isInstalled.set(Boolean(isStandalone));

    // Detecta se é dispositivo iOS (iPhone / iPad)
    const ua = (window.navigator?.userAgent || '').toLowerCase();
    const isIOSDevice = /iphone|ipad|ipod/.test(ua) && !(window as any).MSStream;
    this.isIOS.set(isIOSDevice);

    // Detecta se é dispositivo Mobile
    const isMobileDevice = /android|iphone|ipad|ipod|mobile/.test(ua) || window.innerWidth < 768;
    this.isMobile.set(isMobileDevice);

    // Escuta evento nativo de instalação do Chromium (Android / Chrome / Edge)
    window.addEventListener('beforeinstallprompt', this.onBeforeInstallPrompt);

    // Para usuários de iPhone (Safari não dispara beforeinstallprompt nativo)
    if (isIOSDevice && !isStandalone && !this.wasRecentlyDismissed()) {
      this.scheduleBanner(1500);
    }

    // Quando o app for instalado com sucesso
    window.addEventListener('appinstalled', this.onAppInstalled);
  }

  ngOnDestroy(): void {
    if (this.bannerTimer) {
      clearTimeout(this.bannerTimer);
      this.bannerTimer = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('beforeinstallprompt', this.onBeforeInstallPrompt);
      window.removeEventListener('appinstalled', this.onAppInstalled);
    }
  }

  private wasRecentlyDismissed(): boolean {
    try {
      const dismissed = localStorage.getItem('shoprateio_pwa_dismissed');
      if (!dismissed) return false;
      const time = parseInt(dismissed, 10);
      if (!Number.isFinite(time)) return false;
      // Não incomoda novamente nas próximas 12 horas
      return Date.now() - time < 12 * 60 * 60 * 1000;
    } catch {
      return false;
    }
  }

  dismissBanner() {
    this.showInstallBanner.set(false);
    this.showIOSInstructions.set(false);
    try {
      localStorage.setItem('shoprateio_pwa_dismissed', Date.now().toString());
    } catch {}
  }

  async openInstallPrompt() {
    if (this.isIOS()) {
      this.showIOSInstructions.set(true);
      return;
    }

    if (this.deferredPrompt) {
      const promptEvent = this.deferredPrompt;
      this.deferredPrompt = null;
      try {
        await promptEvent.prompt();
        const choiceResult = await promptEvent.userChoice;
        if (choiceResult?.outcome === 'accepted') {
          this.isInstalled.set(true);
          this.showInstallBanner.set(false);
        }
      } catch {
        // Ignora rejeição se o usuário cancelar ou o navegador bloquear o prompt
      }
    } else {
      // Se chamado manualmente e o prompt não estiver pronto
      this.showInstallBanner.set(true);
    }
  }
}
