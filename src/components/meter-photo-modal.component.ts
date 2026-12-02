import { Component, Input, Output, EventEmitter, OnChanges, SimpleChanges } from '@angular/core';
import { CommonModule, DatePipe, UpperCasePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MeterPhotoRecord } from '../models';
import { cropImageRegion } from '../services/ocr-image-processor';

@Component({
  selector: 'app-meter-photo-modal',
  standalone: true,
  imports: [CommonModule, FormsModule, DatePipe, UpperCasePipe],
  template: `
    @if (isOpen && photo) {
      <div class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 animate-fade-in">
        <!-- Backdrop -->
        <div class="absolute inset-0 bg-black/85 backdrop-blur-sm" (click)="onClose()"></div>
        
        <!-- Modal Card -->
        <div class="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl overflow-hidden w-full max-w-lg relative z-10 max-h-[92vh] flex flex-col animate-scale-in border border-slate-700">
          
          <!-- Modal Header -->
          <div class="bg-slate-900 text-white p-3.5 sm:p-4 flex justify-between items-center border-b border-slate-800">
            <div class="flex items-center gap-2.5">
              <span class="text-xs font-mono font-extrabold bg-teal-500 text-slate-950 px-2 py-0.5 rounded shadow-xs">
                {{ photo.luc }}
              </span>
              <div>
                <h3 class="font-bold text-sm sm:text-base leading-tight truncate max-w-[200px] sm:max-w-xs text-white">
                  {{ photo.storeName }}
                </h3>
                <p class="text-[10px] text-slate-400 mt-0.5">
                  Evidência Fotográfica • {{ photo.type | uppercase }} • Mês: {{ photo.month }}
                </p>
              </div>
            </div>
            <button type="button" (click)="onClose()" 
              aria-label="Fechar modal de evidência fotográfica" 
              class="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 transition-colors font-bold cursor-pointer" 
              title="Fechar">
              <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/>
              </svg>
            </button>
          </div>

          <!-- Photo Canvas / Image Display -->
          <div class="flex-1 bg-slate-950 flex items-center justify-center overflow-hidden relative min-h-[260px] max-h-[58vh]">
            <div class="relative inline-flex items-center justify-center max-w-full max-h-[58vh]">
              <img [src]="photo.photoDataUrl" 
                   alt="Foto do Medidor" 
                   class="block max-w-full max-h-[58vh] object-contain select-none">

              <!-- Mira visual de recorte do visor (quando modo recorte ativo) -->
              @if (cropMode) {
                <div class="absolute inset-0 pointer-events-none z-20">
                  <div class="absolute border-2 border-cyan-400 bg-cyan-400/10 shadow-[0_0_0_9999px_rgba(2,6,23,0.62)] rounded-md transition-all duration-75"
                       [style.left.%]="cropX"
                       [style.top.%]="cropY"
                       [style.width.%]="cropW"
                       [style.height.%]="cropH">
                    <span class="absolute -top-5 left-1 bg-cyan-500 text-slate-950 text-[9px] font-black px-1.5 py-0.2 rounded uppercase tracking-wider">
                      Área do Visor p/ OCR
                    </span>
                  </div>
                </div>
              }
            </div>
            
            <!-- AI Laser Scanner Line & Vision Grid overlay during OCR processing -->
            @if (isReadingOcr === photo.storeId) {
              <div class="laser-scanner-overlay"></div>
              <div class="laser-scanner-line"></div>
              <div class="absolute bottom-3 right-3 bg-indigo-950/90 text-indigo-200 border border-indigo-500/50 px-2.5 py-1 rounded-lg text-[10px] font-mono flex items-center gap-1.5 shadow-lg z-30 animate-pulse">
                <span class="w-2 h-2 rounded-full bg-cyan-400 animate-ping"></span>
                <span>Visão Computacional Ativa</span>
              </div>
            }

            <!-- Badge overlay with verified reading value -->
            <div class="absolute top-3 left-3 bg-slate-900/85 backdrop-blur-md text-white px-2.5 py-1 rounded-lg text-xs font-mono border border-slate-700 flex items-center gap-1.5 shadow-md z-30">
              <span class="text-teal-400 font-bold">🔢 Leitura:</span>
              <strong class="text-white">{{ photo.readingValue || 0 }}</strong>
            </div>
          </div>

          <!-- Status de Leitura OCR com IA (se ativo) -->
          @if (isReadingOcr === photo.storeId) {
            <div class="p-3 bg-indigo-900/90 text-indigo-100 border-b border-indigo-700 flex items-center justify-between text-xs font-bold animate-pulse">
              <div class="flex items-center gap-2">
                <span class="text-lg">⚡</span>
                <div>
                  <p>{{ ocrModelLabel || 'IA' }} lendo mostrador...</p>
                  <p class="text-[10px] text-indigo-300 font-normal">Processando com Gemini / OpenRouter / Groq para alta precisão</p>
                </div>
              </div>
              <span class="text-[10px] bg-indigo-700 px-2 py-0.5 rounded font-mono">OCR ATIVO</span>
            </div>
          }

          <!-- Feedback do OCR -->
          @if (ocrFeedback && ocrFeedback[photo.storeId]; as fb) {
            <div class="p-3 border-b text-xs flex flex-col gap-1.5"
                 [class]="fb.success ? 'bg-emerald-950/90 border-emerald-800 text-emerald-100' : 'bg-amber-950/90 border-amber-800 text-amber-100'">
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <span class="text-lg shrink-0">{{ fb.success ? (fb.provider === 'qwen' ? '⚡' : fb.provider === 'openrouter' ? '🌐' : '🤖') : '⚠️' }}</span>
                  <div>
                    <p class="font-bold leading-tight">{{ fb.message }}</p>
                    @if (fb.explanation) {
                      <p class="text-[10px] opacity-85 mt-0.5">{{ fb.explanation }}</p>
                    }
                  </div>
                </div>
                <button (click)="dismissFeedback.emit(photo.storeId)" 
                  aria-label="Dispensar aviso de feedback" 
                  class="p-1 text-slate-400 hover:text-white font-bold cursor-pointer" 
                  title="Dispensar">✕</button>
              </div>
              @if (fb.success) {
                <div class="text-[10px] opacity-80 flex items-center justify-between border-t border-white/10 pt-1">
                  <span>Motor: {{ fb.modelName }}</span>
                  <span>Confiança: {{ fb.confidence === 'high' ? 'Alta' : 'Média' }}</span>
                </div>
              }
            </div>
          }

          <!-- Footer Details & Operations -->
          <div class="p-3.5 sm:p-4 bg-slate-50 dark:bg-slate-900/90 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div class="flex justify-between items-center text-xs text-slate-600 dark:text-slate-300 flex-wrap gap-2">
              <span class="flex items-center gap-1">
                <span>📅 Capturada em:</span>
                <strong class="font-mono text-slate-800 dark:text-white">{{ photo.capturedAt | date:'dd/MM/yyyy HH:mm:ss' }}</strong>
              </span>
              <div class="flex items-center gap-1.5 flex-wrap">
                @if (photo.synced) {
                  <span class="bg-teal-100 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 text-[10px] font-bold px-2 py-0.5 rounded-full border border-teal-300 dark:border-teal-800 flex items-center gap-1" title="Foto sincronizada na nuvem com Supabase">
                    <span>☁️</span>
                    <span>Supabase Nuvem</span>
                  </span>
                } @else {
                  <span class="bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[10px] font-bold px-2 py-0.5 rounded-full border border-amber-300 dark:border-amber-800 flex items-center gap-1" title="Foto salva localmente, aguardando envio para Supabase">
                    <span>⏳</span>
                    <span>Pendente Nuvem</span>
                  </span>
                  @if (isOnline) {
                    <button type="button" 
                            (click)="syncPhoto.emit(photo)" 
                            class="text-[10px] bg-blue-600 hover:bg-blue-700 text-white font-bold px-2 py-0.5 rounded-full shadow-xs cursor-pointer"
                            title="Enviar esta foto agora para o Supabase">
                      ☁️ Enviar agora
                    </button>
                  }
                }
                <span class="bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-[10px] font-bold px-2 py-0.5 rounded-full border border-emerald-300 dark:border-emerald-800 flex items-center gap-1">
                  <span>✓</span>
                  <span>IndexedDB</span>
                </span>
              </div>
            </div>

            <!-- Botões Principais de Leitura por Foto OCR (se habilitado) -->
            @if (enableOcr) {
              <div class="space-y-1.5">
                <button type="button" 
                  (click)="runOcr.emit({ storeId: photo.storeId, provider: 'auto' })" 
                  [disabled]="isReadingOcr === photo.storeId"
                  class="w-full py-2.5 px-3 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 shadow-sm cursor-pointer">
                  @if (isReadingOcr === photo.storeId) {
                    <span class="animate-spin text-sm">⏳</span>
                    <span>Processando imagem...</span>
                  } @else {
                    <span class="text-base">🤖</span>
                    <span>Ler com IA (Gemini 3.5 • OpenRouter • Qwen)</span>
                  }
                </button>

                <div class="grid grid-cols-3 gap-1.5 text-[11px]">
                  <button type="button"
                    (click)="runOcr.emit({ storeId: photo.storeId, provider: 'gemini' })"
                    [disabled]="isReadingOcr === photo.storeId"
                    class="py-1.5 px-2 bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors">
                    <span>🤖 Gemini</span>
                  </button>
                  <button type="button"
                    (click)="runOcr.emit({ storeId: photo.storeId, provider: 'openrouter' })"
                    [disabled]="isReadingOcr === photo.storeId"
                    class="py-1.5 px-2 bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors">
                    <span>🌐 OpenRouter</span>
                  </button>
                  <button type="button"
                    (click)="runOcr.emit({ storeId: photo.storeId, provider: 'qwen' })"
                    [disabled]="isReadingOcr === photo.storeId"
                    class="py-1.5 px-2 bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors">
                    <span>⚡ Qwen</span>
                  </button>
                </div>

                <!-- Recorte Rápido do Visor p/ OCR de Alta Precisão -->
                <div class="pt-0.5">
                  @if (!cropMode) {
                    <button type="button"
                      (click)="cropMode = true"
                      [disabled]="isReadingOcr === photo.storeId"
                      class="w-full py-1.5 px-2.5 bg-cyan-50 dark:bg-cyan-950/40 hover:bg-cyan-100 dark:hover:bg-cyan-900/60 text-cyan-800 dark:text-cyan-200 border border-cyan-300 dark:border-cyan-800 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                      title="Recorte apenas a janela dos dígitos para eliminar ruído (nº de série, ponteiros) e economizar tokens">
                      <span>🎯 Recortar Visor para OCR Preciso</span>
                    </button>
                  } @else {
                    <div class="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800/90 border border-cyan-400/60 space-y-2 text-[11px]">
                      <div class="flex items-center justify-between gap-2">
                        <span class="font-bold text-cyan-800 dark:text-cyan-300">🎯 Enquadre apenas os dígitos do visor</span>
                        <button type="button" (click)="cropMode = false" class="text-slate-500 hover:text-slate-800 dark:hover:text-white font-bold cursor-pointer">Cancelar</button>
                      </div>
                      <div class="grid grid-cols-2 gap-2">
                        <label class="flex flex-col gap-0.5 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                          <span>Posição Vertical ({{ cropY }}%)</span>
                          <input type="range" min="0" max="75" [(ngModel)]="cropY" class="accent-cyan-500 cursor-pointer">
                        </label>
                        <label class="flex flex-col gap-0.5 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                          <span>Altura da Janela ({{ cropH }}%)</span>
                          <input type="range" min="15" max="60" [(ngModel)]="cropH" class="accent-cyan-500 cursor-pointer">
                        </label>
                      </div>
                      <button type="button"
                        (click)="runCroppedOcr()"
                        [disabled]="isReadingOcr === photo.storeId || isCropping"
                        class="w-full py-2 px-3 bg-cyan-600 hover:bg-cyan-700 disabled:opacity-50 text-white rounded-lg font-bold text-xs flex items-center justify-center gap-1.5 shadow-xs cursor-pointer transition-colors">
                        <span>🎯 Ler Área Recortada com IA</span>
                      </button>
                    </div>
                  }
                </div>
              </div>
            }

            <!-- Action Buttons -->
            <div class="flex items-center gap-2 pt-1 flex-wrap">
              <button type="button" 
                (click)="download.emit(photo)" 
                class="flex-1 py-2.5 px-3 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-1.5 shadow-xs cursor-pointer">
                <span>⬇️ Baixar Foto</span>
              </button>

              @if (enableVoucher) {
                <button type="button" 
                  (click)="openVoucher.emit(photo.storeId)" 
                  class="flex-1 py-2.5 px-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-1.5 shadow-xs cursor-pointer">
                  <span>📲 Ver Espelho</span>
                </button>
              }

              @if (enableReplace) {
                <label class="flex-1 py-2.5 px-3 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-1.5 shadow-xs cursor-pointer text-center"
                       [class.opacity-60]="isReplacing"
                       [class.pointer-events-none]="isReplacing">
                  @if (isReplacing) {
                    <span class="animate-spin text-sm">⏳</span>
                    <span>Substituindo...</span>
                  } @else {
                    <span>🔄 Substituir</span>
                  }
                  <input type="file" 
                         accept="image/*" 
                         capture="environment" 
                         (change)="onPhotoFileChange($event)" 
                         class="hidden"
                         [disabled]="isReplacing">
                </label>
              }

              @if (enableDelete && !isConfirmingDelete) {
                <button type="button" 
                  (click)="isConfirmingDelete = true" 
                  class="py-2.5 px-3 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/60 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800 rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-1 cursor-pointer"
                  title="Excluir evidência fotográfica">
                  <span>🗑️</span>
                  <span>Excluir</span>
                </button>
              }

              <button type="button" 
                (click)="onClose()" 
                class="py-2.5 px-4 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-200 rounded-xl text-xs font-bold transition-colors cursor-pointer">
                Fechar
              </button>

              @if (enableDelete && isConfirmingDelete) {
                <div class="w-full flex items-center gap-2 p-2.5 bg-rose-50 dark:bg-rose-950/80 border border-rose-200 dark:border-rose-800 rounded-xl animate-fade-in text-xs mt-1">
                  <span class="text-rose-800 dark:text-rose-200 font-bold flex-1">Tem certeza que deseja excluir esta foto permanentemente?</span>
                  <button type="button" 
                    (click)="onDeletePhoto()" 
                    class="py-1.5 px-3 bg-rose-600 hover:bg-rose-700 text-white rounded-lg font-bold shadow-xs cursor-pointer">
                    Sim, Excluir
                  </button>
                  <button type="button" 
                    (click)="isConfirmingDelete = false" 
                    class="py-1.5 px-2.5 bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg font-bold cursor-pointer">
                    Cancelar
                  </button>
                </div>
              }
            </div>
          </div>
        </div>
      </div>
    }
  `
})
export class MeterPhotoModalComponent implements OnChanges {
  @Input() photo: MeterPhotoRecord | null = null;
  @Input() isOpen = false;
  @Input() isOnline = true;
  @Input() enableOcr = false;
  @Input() enableVoucher = false;
  @Input() enableReplace = false;
  @Input() enableDelete = true;
  @Input() isReplacing = false;
  @Input() isReadingOcr: string | null = null;
  @Input() ocrModelLabel = '';
  @Input() ocrFeedback: Record<string, any> | null = null;

  @Output() close = new EventEmitter<void>();
  @Output() download = new EventEmitter<MeterPhotoRecord>();
  @Output() syncPhoto = new EventEmitter<MeterPhotoRecord>();
  @Output() runOcr = new EventEmitter<{ storeId: string; provider: 'auto' | 'qwen' | 'gemini' | 'openrouter'; customImageDataUrl?: string }>();
  @Output() openVoucher = new EventEmitter<string>();
  @Output() replacePhoto = new EventEmitter<{ event: Event; photo: MeterPhotoRecord }>();
  @Output() deletePhoto = new EventEmitter<MeterPhotoRecord>();
  @Output() dismissFeedback = new EventEmitter<string>();

  isConfirmingDelete = false;
  cropMode = false;
  isCropping = false;
  cropX = 8;
  cropY = 22;
  cropW = 84;
  cropH = 28;

  ngOnChanges(changes: SimpleChanges) {
    if (changes['isOpen'] || changes['photo']) {
      this.isConfirmingDelete = false;
      this.cropMode = false;
    }
  }

  onClose() {
    this.isConfirmingDelete = false;
    this.cropMode = false;
    this.close.emit();
  }

  async runCroppedOcr() {
    if (!this.photo || this.isCropping) return;
    this.isCropping = true;
    try {
      const cropped = await cropImageRegion(this.photo.photoDataUrl, {
        xPct: this.cropX,
        yPct: this.cropY,
        wPct: this.cropW,
        hPct: this.cropH
      });
      this.cropMode = false;
      this.runOcr.emit({
        storeId: this.photo.storeId,
        provider: 'auto',
        customImageDataUrl: cropped
      });
    } finally {
      this.isCropping = false;
    }
  }

  onDeletePhoto() {
    if (this.photo) {
      this.deletePhoto.emit(this.photo);
      this.isConfirmingDelete = false;
    }
  }

  onPhotoFileChange(event: Event) {
    if (this.photo) {
      this.replacePhoto.emit({ event, photo: this.photo });
      const input = event.target as HTMLInputElement;
      if (input) {
        input.value = '';
      }
    }
  }
}
