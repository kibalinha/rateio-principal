import { Component, EventEmitter, Input, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

@Component({
  selector: 'app-bill-note-modal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    @if (storeId) {
      <div class="fixed inset-0 z-50 flex items-center justify-center p-4">
        <div class="absolute inset-0 bg-black/60 backdrop-blur-md animate-fade-in" (click)="close.emit()"></div>

        <div class="bg-white dark:bg-slate-900 rounded-3xl shadow-2xl p-5 w-full max-w-sm relative z-10 space-y-4 border border-slate-200 dark:border-slate-800 transition-colors animate-scale-in">
          <div class="flex justify-between items-center border-b border-slate-100 dark:border-slate-800 pb-2">
            <h3 class="font-bold text-slate-800 dark:text-white text-sm flex items-center gap-1.5">
              <span>📝 Observação de Campo</span>
            </h3>
            <button (click)="close.emit()" class="text-slate-400 hover:text-slate-600 dark:hover:text-white text-lg font-bold cursor-pointer">✕</button>
          </div>

          <!-- Quick tag suggestions -->
          <div>
            <label class="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1.5">Etiquetas Rápidas</label>
            <div class="flex flex-wrap gap-1.5">
              <button type="button" (click)="noteTextChange.emit('Porta Trancada / Sem Acesso')" class="px-2 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded text-xs cursor-pointer">
                🔒 Sem Acesso
              </button>
              <button type="button" (click)="noteTextChange.emit('Visor Embaçado / Difícil Leitura')" class="px-2 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded text-xs cursor-pointer">
                👁️ Embaçado
              </button>
              <button type="button" (click)="noteTextChange.emit('Relógio Reiniciado / Trocado')" class="px-2 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded text-xs cursor-pointer">
                🔄 Relógio Trocado
              </button>
              <button type="button" (click)="noteTextChange.emit('Suspeita de Vazamento / Salto')" class="px-2 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded text-xs cursor-pointer">
                💧 Vazamento
              </button>
              <button type="button" (click)="noteTextChange.emit('Loja em Reforma')" class="px-2 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded text-xs cursor-pointer">
                🔨 Em Reforma
              </button>
            </div>
          </div>

          <div>
            <label class="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">Texto da Observação</label>
            <textarea
              [ngModel]="noteText"
              (ngModelChange)="noteTextChange.emit($event)"
              placeholder="Ex: Medidor com visor quebrado, leitura estimada com o lojista..."
              class="w-full h-20 p-2.5 text-xs border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-teal-500 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:bg-white dark:focus:bg-slate-800 resize-none"></textarea>
          </div>

          <div class="flex gap-2 pt-1">
            <button type="button" (click)="close.emit()" class="flex-1 py-2 text-xs font-bold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg cursor-pointer">
              Cancelar
            </button>
            <button type="button" (click)="save.emit(storeId)" class="flex-1 py-2 text-xs font-bold text-white bg-teal-600 hover:bg-teal-700 rounded-lg shadow-sm cursor-pointer">
              Salvar Nota
            </button>
          </div>
        </div>
      </div>
    }
  `
})
export class BillNoteModalComponent {
  @Input() storeId: string | null = null;
  @Input() noteText = '';

  @Output() noteTextChange = new EventEmitter<string>();
  @Output() save = new EventEmitter<string>();
  @Output() close = new EventEmitter<void>();
}
