import { Component, EventEmitter, Input, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Store, UtilityType, StoreStatusFilter } from '../models';
import { isStoreActiveInMonth, isStoreHiddenFromTech } from '../services/store.service';

@Component({
  selector: 'app-store-manager-table',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="overflow-x-auto rounded-lg border border-slate-100 dark:border-slate-800">
      <table class="w-full text-left border-collapse">
        <thead>
          <tr class="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 text-xs uppercase tracking-wider font-semibold">
            <th class="p-3.5 pl-4 w-20 text-center" title="Sequência física de leitura no shopping">Rota</th>
            <th class="p-3.5 w-28">LUC</th>
            <th class="p-3.5 w-32">Contrato</th>
            <th class="p-3.5">Nome da Loja</th>
            <th class="p-3.5 text-center w-36">Situação</th>
            <th class="p-3.5 text-center w-36">Serviços</th>

            @if (canManageStores) {
              <th class="p-3.5 pr-4 text-right w-44">Ações</th>
            }
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
          @for (store of stores; track store.id) {
            <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors group" [class.bg-slate-50/50]="!isStoreActiveInSelectedMonth(store)" [class.dark:bg-slate-800/30]="!isStoreActiveInSelectedMonth(store)">
              <td class="p-3.5 pl-4 text-center">
                @if (store.routeOrder) {
                  <span class="inline-flex items-center justify-center min-w-7 px-2 py-0.5 rounded-full text-xs font-mono font-bold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 shadow-2xs" title="Posição {{ store.routeOrder }} na rota de leitura">
                    #{{ store.routeOrder }}
                  </span>
                } @else {
                  <span class="text-slate-300 dark:text-slate-600 text-xs">-</span>
                }
              </td>
              <td class="p-3.5 font-mono font-bold text-slate-700 dark:text-slate-200">
                <span class="bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700">
                  {{ store.luc }}
                </span>
              </td>
              <td class="p-3.5 font-mono text-slate-600 dark:text-slate-400">
                @if (store.contrato) {
                  <span class="text-xs bg-slate-50 dark:bg-slate-800 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 font-semibold text-slate-700 dark:text-slate-300">
                    {{ store.contrato }}
                  </span>
                } @else {
                  <span class="text-slate-300 dark:text-slate-600 text-xs italic">Não inf.</span>
                }
              </td>
              <td class="p-3.5">
                <div class="font-medium flex items-center gap-2 flex-wrap" [class.text-slate-800]="isStoreActiveInSelectedMonth(store)" [class.dark:text-slate-100]="isStoreActiveInSelectedMonth(store)" [class.text-slate-400]="!isStoreActiveInSelectedMonth(store)" [class.dark:text-slate-500]="!isStoreActiveInSelectedMonth(store)">
                  <span>{{ store.name }}</span>
                  @if (isHiddenForActiveTab(store)) {
                    <span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-purple-100 dark:bg-purple-950/70 text-purple-800 dark:text-purple-300 border border-purple-200 dark:border-purple-800" title="Oculta para o Técnico em Campo apenas em {{ tabName }} — mantida no rateio e SAP para ADM">
                      🙈 Só ADM
                    </span>
                  }
                </div>
                @if (!isStoreActiveInSelectedMonth(store) && store.deactivationReason) {
                  <div class="text-[11px] text-amber-700 dark:text-amber-400 mt-0.5">
                    ↳ {{ store.deactivationReason }}
                  </div>
                }
              </td>

              <!-- Situação (Ativa / Inativa) -->
              <td class="p-3.5 text-center">
                @if (isStoreActiveInSelectedMonth(store)) {
                  <span class="px-2.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-xs font-bold border border-emerald-200 dark:border-emerald-800 inline-flex items-center gap-1.5">
                    <span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                    Ativa
                  </span>
                } @else {
                  <div class="inline-flex flex-col items-center">
                    <span class="px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 text-xs font-bold border border-slate-300 dark:border-slate-700 inline-flex items-center gap-1.5">
                      <span class="w-1.5 h-1.5 rounded-full bg-slate-400"></span>
                      Inativa
                    </span>
                    @if (store.deactivatedAt) {
                      <span class="text-[10px] text-slate-400 dark:text-slate-500 font-mono mt-0.5">Desde {{ store.deactivatedAt }}</span>
                    }
                  </div>
                }
              </td>

              <!-- Serviços Habilitados -->
              <td class="p-3.5 text-center">
                <div class="flex justify-center gap-1 text-[11px] font-bold">
                  <span class="px-1.5 py-0.5 rounded" [class]="store.usesLuz ? 'bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-300 dark:text-slate-600'">⚡</span>
                  <span class="px-1.5 py-0.5 rounded" [class]="store.usesAgua ? 'bg-blue-100 dark:bg-blue-950/50 text-blue-800 dark:text-blue-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-300 dark:text-slate-600'">💧</span>
                  <span class="px-1.5 py-0.5 rounded" [class]="store.usesGas ? 'bg-red-100 dark:bg-red-950/50 text-red-800 dark:text-red-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-300 dark:text-slate-600'">🔥</span>
                </div>
              </td>

              @if (canManageStores) {
                <td class="p-3.5 pr-4 text-right">
                  <div class="flex justify-end items-center gap-1.5 flex-wrap">
                    <button (click)="toggleHideFromTech.emit(store)"
                      [title]="isHiddenForActiveTab(store) ? 'Oculta para o Técnico em Campo em ' + tabName + ' (ativa no SAP/ADM). Clique para mostrar ao técnico em ' + tabName + '.' : 'Visível para o Técnico em Campo em ' + tabName + '. Clique para marcar Só ADM apenas em ' + tabName + '.'"
                      class="px-2 py-1 rounded-md transition-colors text-xs font-semibold border cursor-pointer"
                      [class]="isHiddenForActiveTab(store)
                        ? 'bg-purple-100 dark:bg-purple-950/70 text-purple-800 dark:text-purple-200 border-purple-300 dark:border-purple-700 hover:bg-purple-200 dark:hover:bg-purple-900/70'
                        : 'text-slate-600 dark:text-slate-300 hover:text-purple-700 hover:bg-purple-50 dark:hover:bg-purple-950/30 border-slate-200 dark:border-slate-700'">
                      {{ isHiddenForActiveTab(store) ? '🙈 Só ADM' : '👁️ Téc.' }}
                    </button>

                    <button (click)="editStore.emit(store)" class="px-2.5 py-1 text-slate-600 dark:text-slate-300 hover:text-accent hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors text-xs font-semibold border border-slate-200 dark:border-slate-700">
                      Editar
                    </button>

                    @if (isStoreActiveInSelectedMonth(store)) {
                      <button (click)="inactivateStore.emit(store)" title="Inativar loja preservando histórico" class="px-2.5 py-1 text-amber-700 dark:text-amber-400 hover:text-amber-800 dark:hover:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 rounded-md transition-colors text-xs font-semibold border border-amber-200 dark:border-amber-800">
                        Inativar
                      </button>
                    } @else {
                      <button (click)="reactivateStore.emit(store)" title="Reativar loja no rateio" class="px-2.5 py-1 text-emerald-700 dark:text-emerald-400 hover:text-emerald-800 dark:hover:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 rounded-md transition-colors text-xs font-semibold border border-emerald-200 dark:border-emerald-800">
                        Reativar
                      </button>
                    }

                    <button (click)="removeStore.emit(store)" title="Excluir permanentemente" class="p-1 text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 rounded transition-colors text-xs">
                      ✕
                    </button>
                  </div>
                </td>
              }
            </tr>
          } @empty {
            <tr>
              <td [attr.colspan]="canManageStores ? 7 : 6" class="p-10 text-center">
                <div class="max-w-md mx-auto space-y-3">
                  <div class="text-3xl">🏬</div>
                  <p class="font-bold text-slate-700 dark:text-slate-200 text-sm">
                    @if (searchTerm) {
                      Nenhuma loja encontrada para o termo "{{ searchTerm }}".
                    } @else if (statusFilter === 'inactive') {
                      Nenhuma loja inativa cadastrada para {{ tabName }}.
                    } @else if (viewMode === 'month' && !hasListForSelectedMonth) {
                      Mês {{ consultationMonth }} em branco
                    } @else {
                      0 lojas cadastradas no banco de dados para {{ tabName }}.
                    }
                  </p>
                  <p class="text-xs text-slate-500 dark:text-slate-400">
                    @if (viewMode === 'month' && !hasListForSelectedMonth && !searchTerm) {
                      Nenhuma lista mensal foi importada para {{ tabName }} em {{ consultationMonth }}. Os meses sem importação permanecem em branco.
                    } @else {
                      O banco de dados está sincronizado em tempo real. Você pode cadastrar uma nova loja, importar a lista mensal ou carregar lojas de demonstração para testes.
                    }
                  </p>
                  @if (!searchTerm && statusFilter === 'active') {
                    <div class="flex flex-wrap items-center justify-center gap-2 pt-2">
                      @if (viewMode === 'month' && !hasListForSelectedMonth) {
                        <button (click)="openImportForSelectedMonth.emit()" class="px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-lg text-xs font-bold shadow-xs cursor-pointer">
                          + Subir Lista Mensal para {{ consultationMonth }}
                        </button>
                      }
                      <button (click)="openForm.emit()" class="px-3.5 py-2 bg-slate-900 dark:bg-teal-600 hover:bg-slate-800 text-white rounded-lg text-xs font-bold shadow-xs cursor-pointer">
                        + Adicionar Loja Manual
                      </button>
                      <button (click)="loadDemoStores.emit()" class="px-3.5 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg text-xs font-bold border border-slate-300 dark:border-slate-700 cursor-pointer">
                        ⚡ Carregar Lojas de Exemplo
                      </button>
                      <button (click)="refreshStores.emit()" class="px-3 py-2 bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 rounded-lg text-xs font-bold border border-teal-300 dark:border-teal-800 cursor-pointer">
                        🔄 Recarregar Lista
                      </button>
                    </div>
                  }
                </div>
              </td>
            </tr>
          }
        </tbody>
      </table>
    </div>
  `
})
export class StoreManagerTableComponent {
  @Input() stores: Store[] = [];
  @Input() activeTab: UtilityType = 'luz';
  @Input() tabName = 'Luz';
  @Input() viewMode: 'month' | 'all' = 'month';
  @Input() consultationMonth = '';
  @Input() searchTerm = '';
  @Input() statusFilter: StoreStatusFilter | 'hidden_tech' = 'active';
  @Input() hasListForSelectedMonth = false;
  @Input() canManageStores = false;

  @Output() toggleHideFromTech = new EventEmitter<Store>();
  @Output() editStore = new EventEmitter<Store>();
  @Output() inactivateStore = new EventEmitter<Store>();
  @Output() reactivateStore = new EventEmitter<Store>();
  @Output() removeStore = new EventEmitter<Store>();
  @Output() openImportForSelectedMonth = new EventEmitter<void>();
  @Output() openForm = new EventEmitter<void>();
  @Output() loadDemoStores = new EventEmitter<void>();
  @Output() refreshStores = new EventEmitter<void>();

  isStoreActiveInSelectedMonth(store: Store): boolean {
    if (this.viewMode === 'month') {
      return isStoreActiveInMonth(store, this.consultationMonth, false);
    }
    return store.active !== false;
  }

  isHiddenForActiveTab(store: Store): boolean {
    return isStoreHiddenFromTech(store, this.activeTab);
  }
}
