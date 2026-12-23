import { Component, EventEmitter, Input, Output } from '@angular/core';
import { CommonModule, CurrencyPipe, DecimalPipe } from '@angular/common';
import { MeterPhotoRecord, StoreReading, UtilityType } from '../models';
import {
  BillFieldStats,
  BillTableRow,
  NoteEditorOpenEvent,
  PhotoCaptureEvent,
  PhotoDeleteEvent,
  PhotoViewerOpenEvent,
  QuickJustifyEvent,
  ReadingFieldChangeEvent,
  ReadingPasteEvent
} from './bill-subcomponents.types';
import {
  DEFAULT_HIGH_VARIATION_THRESHOLD_PCT,
  isBillRowHighVariation
} from '../services/bill-table.helpers';

@Component({
  selector: 'app-bill-desktop-table',
  standalone: true,
  imports: [CommonModule, CurrencyPipe, DecimalPipe],
  template: `
              <div class="hidden md:block print:block overflow-x-auto print:overflow-visible">
                <table class="w-full text-left border-collapse text-sm">
                <thead class="sticky print:static top-0 z-20 shadow-md print:shadow-none backdrop-blur-md transition-all border-b-2"
                       [class]="utilityType === 'luz' 
                         ? 'bg-slate-900/95 text-white border-amber-400' 
                         : (utilityType === 'gas' 
                           ? 'bg-slate-900/95 text-white border-orange-500' 
                           : 'bg-slate-900/95 text-white border-teal-400')">
                  <tr>
                    <th (click)="toggleSort.emit('storeName')" class="p-3 font-bold uppercase text-[11px] tracking-wider w-28 border-r border-slate-800/80 cursor-pointer select-none hover:bg-slate-800/80 transition-colors" title="Ordenar por Loja">
                      <div class="flex items-center justify-between gap-1">
                        <span>Loja</span>
                        <span class="text-[10px]" [class.opacity-100]="sortBy === 'storeName' || sortBy === 'name'" [class.opacity-40]="sortBy !== 'storeName' && sortBy !== 'name'">
                          {{ (sortBy === 'storeName' || sortBy === 'name') ? (sortDirection === 'asc' ? '▲' : '▼') : '↕' }}
                        </span>
                      </div>
                    </th>
                    <th (click)="toggleSort.emit('prevReading')" class="p-3 font-bold uppercase text-[11px] tracking-wider text-center w-28 border-r border-slate-800/80 cursor-pointer select-none hover:bg-slate-800/80 transition-colors" title="Ordenar por Leitura / Consumo Anterior">
                      <div class="flex items-center justify-center gap-1">
                        <span>Leit. / Cons. Ant.</span>
                        <span class="text-[10px]" [class.opacity-100]="sortBy === 'prevReading' || sortBy === 'prevConsumption'" [class.opacity-40]="sortBy !== 'prevReading' && sortBy !== 'prevConsumption'">
                          {{ (sortBy === 'prevReading' || sortBy === 'prevConsumption') ? (sortDirection === 'asc' ? '▲' : '▼') : '↕' }}
                        </span>
                      </div>
                    </th>
                    <th (click)="toggleSort.emit('currentReading')" class="p-3 font-bold uppercase text-[11px] tracking-wider text-right w-24 border-r border-slate-800/80 cursor-pointer select-none hover:bg-slate-800/80 transition-colors" title="Ordenar por Leitura Atual">
                      <div class="flex items-center justify-end gap-1">
                        <span>Leitura</span>
                        <span class="text-[10px]" [class.opacity-100]="sortBy === 'currentReading'" [class.opacity-40]="sortBy !== 'currentReading'">
                          {{ sortBy === 'currentReading' ? (sortDirection === 'asc' ? '▲' : '▼') : '↕' }}
                        </span>
                      </div>
                    </th>
                    @if (utilityType === 'luz') {
                      <th (click)="toggleSort.emit('constant')" class="p-3 font-bold uppercase text-[11px] tracking-wider text-center w-16 border-r border-slate-800/80 cursor-pointer select-none hover:bg-slate-800/80 transition-colors" title="Ordenar por Constante">
                        <div class="flex items-center justify-center gap-1">
                          <span>Const.</span>
                          <span class="text-[10px]" [class.opacity-100]="sortBy === 'constant'" [class.opacity-40]="sortBy !== 'constant'">
                            {{ sortBy === 'constant' ? (sortDirection === 'asc' ? '▲' : '▼') : '↕' }}
                          </span>
                        </div>
                      </th>
                    }
                    <th (click)="toggleSort.emit('virtual')" class="p-3 font-bold uppercase text-[11px] tracking-wider text-right w-20 border-r border-slate-800/80 cursor-pointer select-none hover:bg-slate-800/80 transition-colors" title="Ordenar por Virtual">
                      <div class="flex items-center justify-end gap-1">
                        <span>Virtual</span>
                        <span class="text-[10px]" [class.opacity-100]="sortBy === 'virtual'" [class.opacity-40]="sortBy !== 'virtual'">
                          {{ sortBy === 'virtual' ? (sortDirection === 'asc' ? '▲' : '▼') : '↕' }}
                        </span>
                      </div>
                    </th>
                    @if (utilityType === 'gas') {
                       <th (click)="toggleSort.emit('adjustment')" class="p-3 font-bold uppercase text-[11px] tracking-wider text-center w-16 border-r border-slate-800/80 cursor-pointer select-none hover:bg-slate-800/80 transition-colors" title="Ordenar por Ajuste Multiplicador">
                         <div class="flex items-center justify-center gap-1">
                           <span>Aj(x)</span>
                           <span class="text-[10px]" [class.opacity-100]="sortBy === 'adjustment'" [class.opacity-40]="sortBy !== 'adjustment'">
                             {{ sortBy === 'adjustment' ? (sortDirection === 'asc' ? '▲' : '▼') : '↕' }}
                           </span>
                         </div>
                       </th>
                       <th (click)="toggleSort.emit('adjustmentAdd')" class="p-3 font-bold uppercase text-[11px] tracking-wider text-center w-20 border-r border-slate-800/80 cursor-pointer select-none hover:bg-slate-800/80 transition-colors" title="Ajuste Adicional em R$ (soma ao valor final a pagar)">
                         <div class="flex items-center justify-center gap-1">
                           <span>Aj(+) R$</span>
                           <span class="text-[10px]" [class.opacity-100]="sortBy === 'adjustmentAdd'" [class.opacity-40]="sortBy !== 'adjustmentAdd'">
                             {{ sortBy === 'adjustmentAdd' ? (sortDirection === 'asc' ? '▲' : '▼') : '↕' }}
                           </span>
                         </div>
                       </th>
                       <th (click)="toggleSort.emit('fcm')" class="p-3 font-bold uppercase text-[11px] tracking-wider text-center w-16 border-r border-slate-800/80 cursor-pointer select-none hover:bg-slate-800/80 transition-colors" title="Ordenar por FCM">
                         <div class="flex items-center justify-center gap-1">
                           <span>FCM</span>
                           <span class="text-[10px]" [class.opacity-100]="sortBy === 'fcm'" [class.opacity-40]="sortBy !== 'fcm'">
                             {{ sortBy === 'fcm' ? (sortDirection === 'asc' ? '▲' : '▼') : '↕' }}
                           </span>
                         </div>
                       </th>
                    } @else {
                       <th (click)="toggleSort.emit('adjustment')" class="p-3 font-bold uppercase text-[11px] tracking-wider text-center w-16 border-r border-slate-800/80 cursor-pointer select-none hover:bg-slate-800/80 transition-colors" title="Ordenar por Ajuste">
                         <div class="flex items-center justify-center gap-1">
                           <span>Ajuste</span>
                           <span class="text-[10px]" [class.opacity-100]="sortBy === 'adjustment'" [class.opacity-40]="sortBy !== 'adjustment'">
                             {{ sortBy === 'adjustment' ? (sortDirection === 'asc' ? '▲' : '▼') : '↕' }}
                           </span>
                         </div>
                       </th>
                    }
                    <th (click)="toggleSort.emit('consumption')" class="p-3 font-bold uppercase text-[11px] tracking-wider text-right w-24 border-r border-slate-800/80 cursor-pointer select-none hover:bg-slate-800/80 transition-colors" title="Ordenar por Consumo">
                      <div class="flex items-center justify-end gap-1">
                        <span>{{ utilityType === 'gas' ? 'Cons. Rateado' : 'Consumo' }}</span>
                        <span class="text-[10px]" [class.opacity-100]="sortBy === 'consumption'" [class.opacity-40]="sortBy !== 'consumption'">
                          {{ sortBy === 'consumption' ? (sortDirection === 'asc' ? '▲' : '▼') : '↕' }}
                        </span>
                      </div>
                    </th>
                    <th (click)="toggleSort.emit('variation')" class="p-3 font-bold uppercase text-[11px] tracking-wider text-right w-16 border-r border-slate-800/80 cursor-pointer select-none hover:bg-slate-800/80 transition-colors" title="Ordenar por Variação">
                      <div class="flex items-center justify-end gap-1">
                        <span>Var (%)</span>
                        <span class="text-[10px]" [class.opacity-100]="sortBy === 'variation'" [class.opacity-40]="sortBy !== 'variation'">
                          {{ sortBy === 'variation' ? (sortDirection === 'asc' ? '▲' : '▼') : '↕' }}
                        </span>
                      </div>
                    </th>
                    @if (utilityType === 'gas') {
                      <th (click)="toggleSort.emit('fluxoCost')" class="p-3 font-bold uppercase text-[11px] tracking-wider text-right w-24 border-r border-slate-800/80 cursor-pointer select-none hover:bg-slate-800/80 transition-colors" title="Ordenar por Fluxo">
                        <div class="flex items-center justify-end gap-1">
                          <span>Fluxo</span>
                          <span class="text-[10px]" [class.opacity-100]="sortBy === 'fluxoCost'" [class.opacity-40]="sortBy !== 'fluxoCost'">
                            {{ sortBy === 'fluxoCost' ? (sortDirection === 'asc' ? '▲' : '▼') : '↕' }}
                          </span>
                        </div>
                      </th>
                    }
                    <th (click)="toggleSort.emit('note')" class="p-3 font-bold uppercase text-[11px] tracking-wider text-right w-24 border-r border-slate-800/80 cursor-pointer select-none hover:bg-slate-800/80 transition-colors" title="Ordenar por Observações de Campo">
                      <div class="flex items-center justify-end gap-1">
                        <span>Obs. Campo</span>
                        <span class="text-[10px]" [class.opacity-100]="sortBy === 'note'" [class.opacity-40]="sortBy !== 'note'">
                          {{ sortBy === 'note' ? (sortDirection === 'asc' ? '▲' : '▼') : '↕' }}
                        </span>
                      </div>
                    </th>
                    <th (click)="toggleSort.emit('hasPhoto')" class="p-3 font-bold uppercase text-[11px] tracking-wider text-center w-24 border-r border-slate-800/80 cursor-pointer select-none hover:bg-slate-800/80 transition-colors" title="Ordenar por Foto do Medidor">
                      <div class="flex items-center justify-center gap-1">
                        <span>Foto Medidor</span>
                        <span class="text-[10px]" [class.opacity-100]="sortBy === 'hasPhoto'" [class.opacity-40]="sortBy !== 'hasPhoto'">
                          {{ sortBy === 'hasPhoto' ? (sortDirection === 'asc' ? '▲' : '▼') : '↕' }}
                        </span>
                      </div>
                    </th>
                    <th (click)="toggleSort.emit('cost')" class="p-3 font-black uppercase text-[11px] tracking-wider text-right w-28 bg-slate-950 text-emerald-400 cursor-pointer select-none hover:bg-slate-900 transition-colors border-l border-slate-800" title="Ordenar por Custo Total">
                      <div class="flex items-center justify-end gap-1">
                        <span>Custo Total</span>
                        <span class="text-[10px]" [class.opacity-100]="sortBy === 'cost'" [class.opacity-40]="sortBy !== 'cost'">
                          {{ sortBy === 'cost' ? (sortDirection === 'asc' ? '▲' : '▼') : '↕' }}
                        </span>
                      </div>
                    </th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100 dark:divide-slate-800/80 bg-white dark:bg-slate-900 transition-colors">
                  @for (item of rows; track item.storeId) {
                    <tr [id]="'store-row-' + item.storeId" class="transition-colors group text-xs border-b border-slate-100 dark:border-slate-800/60"
                        [class.hover:bg-slate-50/90]="!item.validationAlert.hasAlert"
                        [class.dark:hover:bg-slate-800/60]="!item.validationAlert.hasAlert"
                        [class.border-l-4]="true"
                        [class.border-l-rose-500]="item.validationAlert.severity === 'critical'"
                        [class.border-l-amber-500]="item.validationAlert.severity === 'warning'"
                        [class.border-l-emerald-500]="item.isRead && !item.validationAlert.hasAlert"
                        [class.border-l-slate-200]="!item.isRead"
                        [class.dark:border-l-slate-700]="!item.isRead"
                        [class.bg-rose-50/30]="item.validationAlert.severity === 'critical'"
                        [class.dark:bg-rose-950/20]="item.validationAlert.severity === 'critical'"
                        [class.bg-amber-50/20]="item.validationAlert.severity === 'warning'"
                        [class.dark:bg-amber-950/15]="item.validationAlert.severity === 'warning'">
                      <td class="p-3 font-medium text-slate-800 dark:text-slate-100 border-r border-slate-100 dark:border-slate-800">
                          <div class="truncate max-w-[160px] font-semibold flex items-center gap-1.5" [title]="item.storeName">
                            <button type="button"
                              (click)="openStoreComparison.emit(item)"
                              class="truncate text-left hover:text-teal-700 dark:hover:text-teal-400 hover:underline decoration-teal-500/60 underline-offset-2 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 rounded"
                              [title]="'Clique para comparar ' + item.storeName + ' (mês anterior vs. atual com fotos, leitura e consumo)'">
                              {{ item.storeName }}
                            </button>
                            @if (item.validationAlert.hasAlert) {
                              <span class="text-[10px] px-1.5 py-0.5 rounded font-black cursor-help shrink-0 shadow-2xs"
                                [class.bg-rose-600]="item.validationAlert.severity === 'critical'"
                                [class.text-white]="item.validationAlert.severity === 'critical'"
                                [class.bg-amber-500]="item.validationAlert.severity === 'warning'"
                                [class.text-slate-950]="item.validationAlert.severity === 'warning'"
                                [title]="item.validationAlert.message">
                                {{ item.validationAlert.badgeLabel }}
                              </span>
                            }
                          </div>
                          <div class="text-[10px] text-slate-400 font-mono flex items-center gap-1.5 mt-0.5 flex-wrap">
                            @if (item.routeOrder) {
                              <span class="bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 px-1.5 py-0.2 rounded font-bold shadow-2xs" title="Posição {{ item.routeOrder }} na rota de leitura">#{{ item.routeOrder }}</span>
                            }
                            <span class="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 px-1 py-0.5 rounded font-semibold">{{ item.luc }}</span>
                            @if (item.contrato) {
                              <span class="text-slate-300 dark:text-slate-600">•</span>
                              <span class="text-slate-500 dark:text-slate-400 font-medium">Ctr: {{ item.contrato }}</span>
                            }
                            <button type="button" 
                              (click)="toggleExcludeFromBill.emit(item.storeId)" 
                              [disabled]="!canConfigure"
                              [title]="item.excludedFromBill ? 'Esta loja está FORA DO SAP (seu consumo e custo vão para a Área Comum). Clique para incluir no SAP.' : 'Esta loja entra no Valor SAP. Clique para transferir seu valor para a Área Comum (Fora do SAP).'" 
                              class="text-[10px] font-bold px-1.5 py-0.5 rounded cursor-pointer flex items-center gap-1 transition-all border shadow-2xs disabled:opacity-60 disabled:cursor-default"
                              [class]="item.excludedFromBill 
                                ? 'bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-200 border-amber-300 dark:border-amber-700' 
                                : 'bg-slate-50 dark:bg-slate-800 text-slate-500 hover:text-slate-700 dark:text-slate-400 border-slate-200 dark:border-slate-700'">
                              <span>{{ item.excludedFromBill ? '🚫 Fora do SAP' : '✓ No SAP' }}</span>
                            </button>
                            @if (canConfigureBill) {
                              <button type="button"
                                (click)="toggleHideFromTech.emit(item.storeId)"
                                [title]="item.hiddenFromTech ? 'Esta loja está OCULTA para o Técnico em Campo (aparece apenas para ADM / SAP). Clique para mostrar novamente ao técnico.' : 'Visível para o Técnico em Campo. Clique para ocultar do técnico sem excluir do rateio/SAP.'"
                                class="text-[10px] font-bold px-1.5 py-0.5 rounded cursor-pointer flex items-center gap-1 transition-all border shadow-2xs"
                                [class]="item.hiddenFromTech
                                  ? 'bg-purple-100 dark:bg-purple-950/80 text-purple-800 dark:text-purple-200 border-purple-300 dark:border-purple-700'
                                  : 'bg-slate-50 dark:bg-slate-800 text-slate-500 hover:text-purple-700 dark:text-slate-400 border-slate-200 dark:border-slate-700'">
                                <span>{{ item.hiddenFromTech ? '🙈 Só ADM' : '👁️ Téc.' }}</span>
                              </button>
                            }
                            <div class="ml-auto flex items-center gap-2 shrink-0">
                              @if (canEdit) {
                                <button type="button"
                                  (click)="openMeterSwap.emit(item)"
                                  title="Registrar troca de medidor no meio do mês"
                                  [attr.aria-label]="'Registrar troca de medidor da loja ' + item.storeName"
                                  class="text-[10px] font-bold px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-indigo-700 dark:hover:text-indigo-300 hover:border-indigo-300 dark:hover:border-indigo-700 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 transition-colors cursor-pointer flex items-center gap-0.5 shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">
                                  <span aria-hidden="true">🔄</span><span>Troca</span>
                                </button>
                              }
                              <button type="button" (click)="openStoreComparison.emit(item)" title="Comparar mês anterior vs. atual (fotos, leitura e consumo)" class="text-[10px] font-bold text-teal-600 dark:text-teal-400 hover:underline cursor-pointer flex items-center gap-0.5"><span>⇄</span><span>Comparar</span></button>
                              <button type="button" (click)="openStoreVoucher.emit(item)" title="Gerar espelho do lojista" class="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer flex items-center gap-0.5"><span>📲</span><span>Espelho</span></button>
                            </div>
                          </div>
                      </td>
                      <td class="p-2.5 text-center font-mono border-r border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
                        <div class="font-bold text-slate-700 dark:text-slate-300 text-xs tabular-nums" [title]="'Leitura registrada no medidor no mês anterior (' + (item.prevReadingMonth || 'mês anterior') + ')'">
                          {{ item.prevReading | number:'1.0-0' }}
                        </div>
                        @if (item.prevConsumption > 0) {
                          <div class="text-[10px] font-sans font-semibold text-teal-700 dark:text-teal-400 bg-teal-50 dark:bg-teal-950/60 px-1.5 py-0.5 rounded border border-teal-200 dark:border-teal-800/80 mt-1 inline-block" [title]="'Consumo faturado no mês anterior (' + (item.prevReadingMonth || 'mês anterior') + ')'">
                            Ant: {{ item.prevConsumption | number:'1.0-2' }} {{ unit }}
                          </div>
                        } @else if (item.prevReading > 0) {
                          <div class="text-[10px] font-sans font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800/80 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 mt-1 inline-block" [title]="'Leitura base registrada em ' + (item.prevReadingMonth || 'mês anterior') + ' (sem consumo faturado)'">
                            Base: {{ item.prevReadingMonth || 'Inicial' }}
                          </div>
                        } @else {
                          <div class="text-[10px] font-sans font-medium text-slate-400 dark:text-slate-500 mt-1">
                            Sem leitura ant.
                          </div>
                        }
                        @if (item.prevReadingMonth && item.prevReadingMonth !== prevMonth && item.prevReading > 0) {
                          <span class="block text-[9px] text-indigo-600 dark:text-indigo-400 font-bold font-sans mt-0.5" [title]="'Última leitura válida no histórico (' + item.prevReadingMonth + ')'">
                            Ref: {{ item.prevReadingMonth }}
                          </span>
                        }
                      </td>
                      <td class="p-3 border-r border-slate-100 dark:border-slate-800">
                         <div class="flex flex-col gap-1">
                            @if (canEdit) {
                              <input type="number" 
                                step="0.0001" 
                                inputmode="decimal"
                                [value]="getDraftDisplayValue(item.storeId, 'reading', item.currentReading)"
                                (focus)="startDraft(item.storeId, 'reading', item.currentReading)"
                                (input)="onDraftInput($event)"
                                (blur)="commitDraft(item.storeId, 'reading')"
                                (keydown.enter)="onDraftEnter(item.storeId, 'reading', $event)"
                                (keydown.escape)="onDraftEscape(item.storeId, 'reading', item.currentReading, $event)"
                                (paste)="onDraftPaste($event, item.storeId, 'reading')"
                                [id]="'reading-input-' + item.storeId"
                                class="w-full text-right bg-white dark:bg-slate-950 dark:text-white border-2 rounded-lg px-2 py-1 focus:ring-2 font-mono font-black tabular-nums transition-all text-xs"
                                [class.border-rose-500]="item.validationAlert.severity === 'critical'"
                                [class.ring-2]="item.validationAlert.hasAlert && !item.anomalyConfirmed"
                                [class.ring-rose-400]="item.validationAlert.severity === 'critical' && !item.anomalyConfirmed"
                                [class.border-amber-500]="item.validationAlert.severity === 'warning' && !item.anomalyConfirmed"
                                [class.ring-amber-400]="item.validationAlert.severity === 'warning' && !item.anomalyConfirmed"
                                [class.border-emerald-400]="(item.isRead && !item.validationAlert.hasAlert) || item.anomalyConfirmed"
                                [class.border-slate-300]="!item.isRead"
                                [class.dark:border-slate-700]="!item.isRead"
                                [title]="item.validationAlert.hasAlert ? item.validationAlert.message : ''"
                                placeholder="0">
                            } @else {
                              <span
                                class="w-full text-right block font-mono font-black tabular-nums text-xs px-2 py-1 rounded-lg bg-slate-50/70 dark:bg-slate-800/40"
                                [class.text-rose-600]="item.validationAlert.severity === 'critical' && !item.anomalyConfirmed"
                                [class.text-amber-600]="item.validationAlert.severity === 'warning' && !item.anomalyConfirmed"
                                [class.text-slate-800]="!item.validationAlert.hasAlert || item.anomalyConfirmed"
                                [class.dark:text-slate-100]="!item.validationAlert.hasAlert || item.anomalyConfirmed"
                                [title]="item.validationAlert.hasAlert ? item.validationAlert.message : ''">
                                {{ item.isRead ? (item.currentReading | number:'1.0-4') : '—' }}
                              </span>
                            }

                            @if (canEdit) {
                              @if (item.decimalTypoSuggestion; as typo) {
                                <button type="button"
                                  (click)="applyDecimalTypo.emit({ storeId: item.storeId, suggestedReading: typo.suggestedReading })"
                                  [title]="typo.reason"
                                  [attr.aria-label]="'Aplicar sugestão 10× de ' + typo.suggestedReading + ' para ' + item.storeName + '. ' + typo.reason"
                                  class="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/70 dark:hover:bg-amber-900/70 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700 cursor-pointer flex items-center gap-1 shadow-2xs transition-colors w-fit self-end tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500">
                                  <span aria-hidden="true">⚡</span>
                                  <span>Sugestão 10×: {{ typo.suggestedReading }}</span>
                                </button>
                              }
                            }

                            @if (item.validationAlert.hasAlert) {
                              <button type="button" 
                                (click)="openAnomalyModal.emit(item)"
                                class="text-[9px] font-bold px-1.5 py-0.5 rounded cursor-pointer flex items-center gap-1 shadow-2xs transition-all w-fit self-end"
                                [class]="item.anomalyConfirmed 
                                  ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800'
                                  : (item.validationAlert.severity === 'critical'
                                      ? 'bg-rose-100 dark:bg-rose-950/70 text-rose-800 dark:text-rose-200 border border-rose-300 dark:border-rose-800 animate-pulse'
                                      : 'bg-amber-100 dark:bg-amber-950/70 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-800')">
                                <span>{{ item.validationAlert.badgeLabel }}</span>
                              </button>
                            }

                            @if (item.isJustified) {
                              <div class="flex items-center justify-between gap-1 mt-0.5">
                                <span class="text-[9px] font-bold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/70 px-1.5 py-0.2 rounded border border-amber-300 dark:border-amber-800 truncate" [title]="'Justificada: ' + (item.justificationReason || '')">
                                  ⚖️ {{ item.justificationReason || 'Justificada' }}
                                </span>
                                @if (canEdit) {
                                  <button type="button" 
                                    (click)="openQuickJustifyModal.emit(item)"
                                    class="text-[9px] text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                                    title="Alterar justificativa">✏️</button>
                                }
                              </div>
                            } @else if (canEdit && !item.isRead) {
                              <div class="flex items-center gap-1 justify-end mt-0.5">
                                @if (item.isFrequentZero) {
                                  <button type="button" 
                                    (click)="quickJustifyStore.emit({ storeId: item.storeId, reason: item.learnedReason || 'Loja Fechada / Vaga', replicatePrevReading: true })"
                                    class="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/80 dark:hover:bg-amber-900 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700 cursor-pointer shadow-2xs flex items-center gap-0.5"
                                    [title]="'Preenchimento rápido: ' + item.consecutiveZeroMonths + ' meses com consumo zero (' + item.learnedReason + ')'">
                                    <span>⚡ 0</span>
                                  </button>
                                }
                                <button type="button"
                                  (click)="openQuickJustifyModal.emit(item)"
                                  class="text-[9px] font-medium px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-600 cursor-pointer"
                                  title="Justificar loja não lida (ex: fechada/em reforma)">
                                  <span>⚖️ Justificar</span>
                                </button>
                              </div>
                            }
                         </div>
                      </td>
                      
                      @if (utilityType === 'luz') {
                          <td class="p-3 border-r border-slate-100 dark:border-slate-800">
                              <input type="number" step="0.0001" [value]="getDraftDisplayValue(item.storeId, 'constant', item.constant)" (focus)="startDraft(item.storeId, 'constant', item.constant)" (input)="onDraftInput($event)" (blur)="commitDraft(item.storeId, 'constant')" (keydown.enter)="onDraftEnter(item.storeId, 'constant', $event)" (keydown.escape)="onDraftEscape(item.storeId, 'constant', item.constant, $event)" (paste)="onDraftPaste($event, item.storeId, 'constant')" [disabled]="!canConfigure" class="w-full text-center bg-transparent border-b border-transparent hover:border-slate-300 focus:border-teal-500 text-slate-600 dark:text-slate-300 disabled:opacity-50" placeholder="1">
                          </td>
                      }
                      <td class="p-3 border-r border-slate-100 dark:border-slate-800">
                          <input type="number" step="0.0001" [value]="getDraftDisplayValue(item.storeId, 'virtual', item.virtual)" (focus)="startDraft(item.storeId, 'virtual', item.virtual)" (input)="onDraftInput($event)" (blur)="commitDraft(item.storeId, 'virtual')" (keydown.enter)="onDraftEnter(item.storeId, 'virtual', $event)" (keydown.escape)="onDraftEscape(item.storeId, 'virtual', item.virtual, $event)" (paste)="onDraftPaste($event, item.storeId, 'virtual')" [disabled]="!canConfigure" class="w-full text-right bg-transparent border border-slate-200 dark:border-slate-700 rounded px-1 py-0.5 focus:border-teal-500 text-blue-600 dark:text-blue-400 placeholder-slate-300 disabled:border-none disabled:text-slate-400 font-semibold" placeholder="—" title="Consumo Virtual (override manual - deixe vazio para usar medição normal)">
                      </td>

                      @if (utilityType === 'gas') {
                          <td class="p-3 border-r border-slate-100 dark:border-slate-800">
                              <input type="number" step="0.000001" [value]="getDraftDisplayValue(item.storeId, 'adjustment', item.adjustment)" (focus)="startDraft(item.storeId, 'adjustment', item.adjustment)" (input)="onDraftInput($event)" (blur)="commitDraft(item.storeId, 'adjustment')" (keydown.enter)="onDraftEnter(item.storeId, 'adjustment', $event)" (keydown.escape)="onDraftEscape(item.storeId, 'adjustment', item.adjustment, $event)" (paste)="onDraftPaste($event, item.storeId, 'adjustment')" [disabled]="!canConfigure" class="w-full text-center bg-transparent border-b border-transparent hover:border-slate-300 focus:border-teal-500 text-slate-500 dark:text-slate-400 disabled:opacity-50" placeholder="1.347">
                          </td>
                          <td class="p-3 border-r border-slate-100 dark:border-slate-800">
                              <input type="number" step="0.01" [value]="getDraftDisplayValue(item.storeId, 'adjustmentAdd', item.adjustmentAdd)" (focus)="startDraft(item.storeId, 'adjustmentAdd', item.adjustmentAdd)" (input)="onDraftInput($event)" (blur)="commitDraft(item.storeId, 'adjustmentAdd')" (keydown.enter)="onDraftEnter(item.storeId, 'adjustmentAdd', $event)" (keydown.escape)="onDraftEscape(item.storeId, 'adjustmentAdd', item.adjustmentAdd, $event)" (paste)="onDraftPaste($event, item.storeId, 'adjustmentAdd')" [disabled]="!canConfigure" class="w-full text-center bg-transparent border-b border-transparent hover:border-slate-300 focus:border-teal-500 text-slate-600 dark:text-slate-300 disabled:opacity-50 font-mono" placeholder="0.00" title="Ajuste Adicional em R$ (soma ao valor final a pagar)">
                          </td>
                           <td class="p-3 border-r border-slate-100 dark:border-slate-800">
                              <input type="number" step="0.000001" [value]="getDraftDisplayValue(item.storeId, 'fcm', item.fcm)" (focus)="startDraft(item.storeId, 'fcm', item.fcm)" (input)="onDraftInput($event)" (blur)="commitDraft(item.storeId, 'fcm')" (keydown.enter)="onDraftEnter(item.storeId, 'fcm', $event)" (keydown.escape)="onDraftEscape(item.storeId, 'fcm', item.fcm, $event)" (paste)="onDraftPaste($event, item.storeId, 'fcm')" [disabled]="!canConfigure" class="w-full text-center bg-transparent border-b border-transparent hover:border-slate-300 focus:border-teal-500 text-slate-500 dark:text-slate-400 disabled:opacity-50" placeholder="1.0727">
                          </td>
                      } @else {
                          <td class="p-3 border-r border-slate-100 dark:border-slate-800">
                            <input type="number" step="0.000001" [value]="getDraftDisplayValue(item.storeId, 'adjustment', item.adjustment)" (focus)="startDraft(item.storeId, 'adjustment', item.adjustment)" (input)="onDraftInput($event)" (blur)="commitDraft(item.storeId, 'adjustment')" (keydown.enter)="onDraftEnter(item.storeId, 'adjustment', $event)" (keydown.escape)="onDraftEscape(item.storeId, 'adjustment', item.adjustment, $event)" (paste)="onDraftPaste($event, item.storeId, 'adjustment')" [disabled]="!canConfigure" class="w-full text-center bg-transparent border-b border-transparent hover:border-slate-300 focus:border-teal-500 text-slate-500 dark:text-slate-400 disabled:opacity-50" placeholder="1">
                          </td>
                      }
                      <td class="p-3 text-right font-mono border-r border-slate-100 dark:border-slate-800">
                        <div class="font-black text-slate-800 dark:text-slate-100 text-sm tabular-nums" [title]="'Consumo atual faturado: ' + (item.consumption | number:'1.0-4') + ' ' + unit + (item.prevConsumption ? ' (Mês anterior: ' + (item.prevConsumption | number:'1.0-2') + ' ' + unit + ')' : '')">
                          {{ item.consumption | number:'1.0-4' }}
                        </div>
                        @if (item.isRead && item.prevReading <= 0 && item.virtual === undefined) {
                          <div class="text-[9px] text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 rounded px-1 py-0.2 font-sans font-bold mt-0.5 inline-block" title="1ª leitura sem mês anterior: ponteiro gravado como base inicial. Para cobrar neste mês, informe Consumo Virtual.">
                            🆕 1ª Leitura (Base)
                          </div>
                        } @else if (item.prevConsumption > 0) {
                          <div class="text-[10px] text-slate-400 dark:text-slate-500 font-sans font-medium mt-0.5" title="Consumo registrado no mês anterior">
                            ant: {{ item.prevConsumption | number:'1.0-2' }}
                          </div>
                        }
                        @if (item.isGasDistributed) {
                          <div class="text-[10px] text-orange-600 dark:text-orange-400 font-sans font-bold" [title]="'Medição bruta em campo: ' + (item.rawConsumption | number:'1.0-4') + ' m³ (ajustado pelo fator ' + (item.gasFactor | number:'1.4-4') + 'x)'">
                            bruto: {{ item.rawConsumption | number:'1.0-2' }}
                          </div>
                        }
                      </td>
                      <td class="p-3 text-right font-mono text-[10px] border-r border-slate-100 dark:border-slate-800">
                        @if (item.variation !== 0) {
                          <span class="inline-flex items-center px-1.5 py-0.5 rounded-md font-bold tabular-nums shadow-2xs" 
                                [class]="isHighVar(item) ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800/60' : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/60'">
                            {{ item.variation > 0 ? '+' : '' }}{{ item.variation | number:'1.1-1' }}%
                          </span>
                        } @else {
                          <span class="text-slate-400 dark:text-slate-500 font-mono text-[10px]">0,0%</span>
                        }
                      </td>
                      @if (utilityType === 'gas') {
                          <td class="p-3 border-r border-slate-100 dark:border-slate-800">
                              <input type="number" step="0.01" [value]="getDraftDisplayValue(item.storeId, 'fluxoCost', item.fluxoCost)" (focus)="startDraft(item.storeId, 'fluxoCost', item.fluxoCost)" (input)="onDraftInput($event)" (blur)="commitDraft(item.storeId, 'fluxoCost')" (keydown.enter)="onDraftEnter(item.storeId, 'fluxoCost', $event)" (keydown.escape)="onDraftEscape(item.storeId, 'fluxoCost', item.fluxoCost, $event)" (paste)="onDraftPaste($event, item.storeId, 'fluxoCost')" [disabled]="!canConfigure" class="w-full text-right bg-transparent border-b border-transparent hover:border-slate-300 focus:border-teal-500 text-slate-600 dark:text-slate-300 disabled:opacity-50" placeholder="0.00">
                          </td>
                      }
                      <!-- Observação de Campo Desktop -->
                      <td class="p-3 border-r border-slate-100 dark:border-slate-800 text-right">
                        @if (item.note) {
                          @if (canEdit) {
                            <button type="button" (click)="openNoteEditor.emit({ storeId: item.storeId, currentNote: item.note })" class="inline-block max-w-[100px] truncate bg-amber-50 dark:bg-amber-950/50 hover:bg-amber-100 dark:hover:bg-amber-900/60 text-amber-900 dark:text-amber-200 border border-amber-200 dark:border-amber-800 px-1.5 py-0.5 rounded text-[10px] shadow-2xs font-medium cursor-pointer" [title]="item.note + ' (clique para editar)'">
                              {{ item.note }}
                            </button>
                          } @else {
                            <span class="inline-block max-w-[100px] truncate bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 border border-amber-200 dark:border-amber-800 px-1.5 py-0.5 rounded text-[10px] shadow-2xs font-medium" [title]="item.note">
                              {{ item.note }}
                            </span>
                          }
                        } @else if (canEdit) {
                          <button type="button" (click)="openNoteEditor.emit({ storeId: item.storeId })" class="text-[10px] text-slate-400 hover:text-teal-600 dark:hover:text-teal-400 transition-colors cursor-pointer">
                            + nota
                          </button>
                        } @else {
                          <span class="text-[10px] text-slate-400">—</span>
                        }
                      </td>
                      <!-- Foto do Medidor Desktop -->
                      <td class="p-3 border-r border-slate-100 dark:border-slate-800 text-center">
                        @if (isReadingOcr === item.storeId) {
                          <span class="inline-flex items-center gap-1 text-[10px] text-indigo-700 dark:text-indigo-300 font-bold animate-pulse">
                            <span class="animate-spin text-xs">⚡</span>
                            <span>Lendo IA...</span>
                          </span>
                        } @else if (meterPhotos[item.storeId]) {
                          <div class="inline-flex items-center gap-1">
                            <button type="button" 
                              (click)="openPhotoViewer.emit({ storeId: item.storeId })" 
                              class="inline-flex items-center gap-1 px-2 py-0.5 bg-teal-50 dark:bg-teal-950/60 hover:bg-teal-100 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-800 rounded text-[10px] font-bold transition-all cursor-pointer shadow-2xs">
                              <span>📷 Foto</span>
                              @if (meterPhotos[item.storeId].synced) {
                                <span class="text-[9px] text-teal-600 dark:text-teal-400" title="Foto sincronizada na nuvem com Supabase">☁️</span>
                              } @else {
                                <span class="text-[9px] text-amber-500" title="Salva localmente no IndexedDB, pendente envio para nuvem">⏳</span>
                              }
                            </button>
                            @if (canEdit) {
                              <button type="button" 
                                (click)="runOcr.emit(item.storeId)" 
                                class="inline-flex items-center px-1.5 py-0.5 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 text-indigo-800 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 rounded text-[9px] font-bold transition-all cursor-pointer shadow-2xs"
                                title="Ler visor com IA (Groq Qwen ou Gemini)">
                                <span>⚡</span>
                              </button>
                              <button type="button" 
                                (click)="deletePhoto.emit({ storeId: item.storeId, storeName: item.storeName })" 
                                class="p-0.5 text-slate-400 hover:text-rose-600 transition-colors cursor-pointer text-[10px]"
                                title="Excluir foto do medidor">
                                <span>🗑️</span>
                              </button>
                            }
                          </div>
                        } @else if (canEdit) {
                          <label class="cursor-pointer text-[10px] text-slate-400 hover:text-teal-700 dark:hover:text-teal-400 inline-flex items-center gap-0.5 transition-colors">
                            <span>+ foto</span>
                            <input type="file" 
                              accept="image/*" 
                              capture="environment" 
                              (change)="photoCaptured.emit({ event: $event, storeId: item.storeId, storeName: item.storeName, luc: item.luc, currentReading: item.currentReading })" 
                              class="hidden">
                          </label>
                        } @else {
                          <span class="text-[10px] text-slate-400">—</span>
                        }
                      </td>
                      <td class="p-3 text-right font-mono font-black tabular-nums text-sm bg-slate-50/70 dark:bg-slate-950/50 border-l border-slate-100 dark:border-slate-800"
                          [class.text-amber-500]="utilityType === 'luz'"
                          [class.text-orange-500]="utilityType === 'gas'"
                          [class.text-teal-700]="utilityType === 'agua'"
                          [class.dark:text-teal-400]="utilityType === 'agua'">
                        @if (item.excludedFromBill) {
                          <span class="text-amber-600 dark:text-amber-400 block line-through opacity-60 text-[10px]">
                            {{ item.originalCost | currency:'BRL' }}
                          </span>
                          <span class="text-amber-700 dark:text-amber-300 font-extrabold text-xs block">
                            R$ 0,00
                          </span>
                          <span class="text-[9px] text-amber-600 dark:text-amber-400 font-bold uppercase tracking-wider block">
                            Fora do SAP (Área Comum)
                          </span>
                        } @else {
                          {{ item.cost | currency:'BRL' }}
                        }
                        @if (item.prevCost) {
                          <div class="text-[10px] text-slate-400 dark:text-slate-500 font-sans font-medium mt-0.5 tracking-tight" [title]="'Valor faturado no mês anterior (' + (item.prevReadingMonth || 'mês anterior') + ')'">
                            ant: {{ item.prevCost | currency:'BRL' }}
                          </div>
                        }
                      </td>
                    </tr>
                  }
                  @if (rows.length === 0) {
                    <tr>
                      <td [attr.colspan]="utilityType === 'gas' ? 13 : (utilityType === 'luz' ? 11 : 10)" class="p-10 text-center text-slate-400 text-xs">
                        @if (statusFilter === 'prev_missing') {
                          <div class="py-6 space-y-2 max-w-md mx-auto">
                            <div class="text-4xl">✨</div>
                            <p class="font-black text-emerald-600 dark:text-emerald-400 text-sm">Todas as lojas do mês anterior já foram lidas!</p>
                            <p class="text-slate-500 dark:text-slate-400 text-xs">
                              Parabéns! Nenhuma loja que tinha medição em <strong>{{ prevMonth }}</strong> ficou para trás neste mês.
                            </p>
                            <button type="button" (click)="resetStatusFilter.emit()" class="mt-2 px-3.5 py-1.5 bg-slate-900 dark:bg-slate-700 text-white rounded-xl text-xs font-bold cursor-pointer transition-colors shadow-xs">
                              Ver Todas as Lojas
                            </button>
                          </div>
                        } @else if (searchQuery) {
                          Nenhuma loja encontrada para o termo pesquisado.
                        } @else if (!hasMonthlyListForSelectedMonth) {
                          <div class="py-4 space-y-2 max-w-md mx-auto">
                            <div class="text-3xl">📋</div>
                            <p class="font-bold text-slate-700 dark:text-slate-200 text-sm">Mês {{ selectedMonth }} em branco</p>
                            <p class="text-slate-400 text-xs">
                              Nenhuma lista de lojas foi importada para <strong>{{ selectedMonth }}</strong>.
                              Os meses sem importação permanecem em branco.
                            </p>
                            @if (canConfigureBill) {
                              <a href="#stores" class="inline-block mt-2 px-3.5 py-1.5 bg-teal-600 hover:bg-teal-700 text-white rounded text-xs font-bold transition-colors">
                                Ir para a aba Lojas e Subir Lista Mensal
                              </a>
                            }
                          </div>
                        } @else {
                          Nenhuma loja encontrada para os filtros selecionados.
                        }
                      </td>
                    </tr>
                  }
                </tbody>
                <!-- Rodapé Contábil da Tabela Desktop -->
                <tfoot class="sticky bottom-0 z-10 bg-slate-900 text-white border-t-2 border-slate-700 font-mono text-xs shadow-lg">
                  <tr>
                    <td class="p-3 font-bold border-r border-slate-800" colspan="2">
                      <div class="flex items-center justify-between">
                        <span class="text-[11px] uppercase tracking-wider text-slate-400 font-sans">Totais:</span>
                        <span class="text-xs text-slate-200 font-sans font-bold">
                          {{ rows.length }} lojas ({{ fieldStats.completed }} lidas)
                        </span>
                      </div>
                    </td>
                    <td class="p-3 text-right border-r border-slate-800 text-slate-400 text-[11px]">—</td>
                    @if (utilityType === 'luz') {
                      <td class="p-3 border-r border-slate-800 text-center text-slate-500 text-[10px]">—</td>
                    }
                    <td class="p-3 border-r border-slate-800 text-center text-slate-500 text-[10px]">—</td>
                    @if (utilityType === 'gas') {
                      <td class="p-3 border-r border-slate-800 text-center text-slate-500 text-[10px]">—</td>
                      <td class="p-3 border-r border-slate-800 text-center text-slate-500 text-[10px]">—</td>
                      <td class="p-3 border-r border-slate-800 text-center text-slate-500 text-[10px]">—</td>
                    } @else {
                      <td class="p-3 border-r border-slate-800 text-center text-slate-500 text-[10px]">—</td>
                    }
                    <td class="p-3 text-right font-black border-r border-slate-800 text-slate-100 tabular-nums">
                      {{ totalDistributedConsumption | number:'1.0-4' }}
                    </td>
                    <td class="p-3 text-right border-r border-slate-800 text-slate-500 text-[10px]">—</td>
                    @if (utilityType === 'gas') {
                      <td class="p-3 border-r border-slate-800 text-center text-slate-500 text-[10px]">—</td>
                    }
                    <td class="p-3 border-r border-slate-800 text-center text-slate-500 text-[10px]">—</td>
                    <td class="p-3 border-r border-slate-800 text-center text-slate-500 text-[10px]">—</td>
                    <td class="p-3 text-right font-black tabular-nums text-sm border-l border-slate-800"
                        [class.text-amber-400]="utilityType === 'luz'"
                        [class.text-orange-400]="utilityType === 'gas'"
                        [class.text-teal-300]="utilityType === 'agua'">
                      {{ totalDistributedCost | currency:'BRL' }}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
  `
})
export class BillDesktopTableComponent {
  @Input({ required: true }) utilityType: UtilityType = 'luz';
  @Input({ required: true }) unit = 'kWh';
  @Input({ required: true }) selectedMonth = '';
  @Input({ required: true }) prevMonth = '';
  @Input({ required: true }) rows: BillTableRow[] = [];
  @Input({ required: true }) fieldStats: BillFieldStats = { total: 0, completed: 0, pending: 0, alerts: 0, progressPct: 0 };
  @Input({ required: true }) sortBy = 'route';
  @Input({ required: true }) sortDirection: 'asc' | 'desc' = 'asc';
  @Input({ required: true }) statusFilter = 'all';
  @Input({ required: true }) searchQuery = '';
  @Input({ required: true }) hasMonthlyListForSelectedMonth = true;
  @Input({ required: true }) canEdit = false;
  @Input({ required: true }) canConfigure = false;
  @Input({ required: true }) canConfigureBill = false;
  @Input({ required: true }) totalDistributedConsumption = 0;
  @Input({ required: true }) totalDistributedCost = 0;
  @Input({ required: true }) isReadingOcr: string | null = null;
  @Input({ required: true }) meterPhotos: Record<string, MeterPhotoRecord> = {};

  @Input() highVariationThresholdPct = DEFAULT_HIGH_VARIATION_THRESHOLD_PCT;
  @Input() highVariationMinCostImpact = 0;

  @Output() toggleSort = new EventEmitter<string>();
  @Output() readingChange = new EventEmitter<ReadingFieldChangeEvent>();
  @Output() readingBlur = new EventEmitter<string>();
  @Output() pasteCell = new EventEmitter<ReadingPasteEvent>();
  @Output() toggleExcludeFromBill = new EventEmitter<string>();
  @Output() toggleHideFromTech = new EventEmitter<string>();
  @Output() openStoreVoucher = new EventEmitter<BillTableRow>();
  @Output() openStoreComparison = new EventEmitter<BillTableRow>();
  @Output() openAnomalyModal = new EventEmitter<BillTableRow>();
  @Output() openQuickJustifyModal = new EventEmitter<BillTableRow>();
  @Output() quickJustifyStore = new EventEmitter<QuickJustifyEvent>();
  @Output() openNoteEditor = new EventEmitter<NoteEditorOpenEvent>();
  @Output() openPhotoViewer = new EventEmitter<PhotoViewerOpenEvent>();
  @Output() runOcr = new EventEmitter<string>();
  @Output() deletePhoto = new EventEmitter<PhotoDeleteEvent>();
  @Output() photoCaptured = new EventEmitter<PhotoCaptureEvent>();
  @Output() resetStatusFilter = new EventEmitter<void>();
  @Output() applyDecimalTypo = new EventEmitter<{ storeId: string; suggestedReading: number }>();
  @Output() openMeterSwap = new EventEmitter<BillTableRow>();

  private activeDraftKey: string | null = null;
  private draftOriginal = '';
  private draftValue = '';
  private skipNextReadingBlurKey: string | null = null;

  private getDraftKey(storeId: string, field: keyof StoreReading): string {
    return `${storeId}:${String(field)}`;
  }

  private formatNumericValue(value: number | null | undefined): string {
    return value === null || value === undefined ? '' : String(value);
  }

  getDraftDisplayValue(
    storeId: string,
    field: keyof StoreReading,
    currentValue: number | null | undefined
  ): string {
    const key = this.getDraftKey(storeId, field);
    if (this.activeDraftKey === key) {
      return this.draftValue;
    }
    return this.formatNumericValue(currentValue);
  }

  startDraft(
    storeId: string,
    field: keyof StoreReading,
    currentValue: number | null | undefined
  ): void {
    const key = this.getDraftKey(storeId, field);
    if (this.skipNextReadingBlurKey === key) {
      this.skipNextReadingBlurKey = null;
    }
    const formatted = this.formatNumericValue(currentValue);
    this.activeDraftKey = key;
    this.draftOriginal = formatted;
    this.draftValue = formatted;
  }

  onDraftInput(event: Event): void {
    const target = event.target as HTMLInputElement | null;
    if (!target) return;
    this.draftValue = target.value;
  }

  commitDraft(storeId: string, field: keyof StoreReading, fromEnter = false): void {
    const key = this.getDraftKey(storeId, field);

    if (!fromEnter && this.skipNextReadingBlurKey === key) {
      this.skipNextReadingBlurKey = null;
      return;
    }

    if (this.activeDraftKey === key) {
      const nextValue = this.draftValue;
      const changed = nextValue !== this.draftOriginal;
      this.activeDraftKey = null;
      this.draftOriginal = '';
      this.draftValue = '';

      if (changed) {
        this.readingChange.emit({ storeId, field, value: nextValue });
      }
    }

    if (field === 'reading') {
      if (fromEnter) {
        this.skipNextReadingBlurKey = key;
      }
      this.readingBlur.emit(storeId);
    }
  }

  onDraftEnter(storeId: string, field: keyof StoreReading, event: Event): void {
    event.preventDefault();
    this.commitDraft(storeId, field, true);
    const target = event.target as HTMLInputElement | null;
    target?.blur();
  }

  onDraftEscape(
    storeId: string,
    field: keyof StoreReading,
    currentValue: number | null | undefined,
    event: Event
  ): void {
    event.preventDefault();
    const key = this.getDraftKey(storeId, field);
    if (this.activeDraftKey === key) {
      this.activeDraftKey = null;
      this.draftOriginal = '';
      this.draftValue = '';
    }
    if (field === 'reading') {
      this.skipNextReadingBlurKey = key;
    }
    const target = event.target as HTMLInputElement | null;
    if (target) {
      target.value = this.formatNumericValue(currentValue);
      target.blur();
    }
  }

  onDraftPaste(event: ClipboardEvent, storeId: string, field: keyof StoreReading): void {
    this.pasteCell.emit({ event, storeId, field });
    if (event.defaultPrevented && this.activeDraftKey === this.getDraftKey(storeId, field)) {
      this.activeDraftKey = null;
      this.draftOriginal = '';
      this.draftValue = '';
    }
  }

  isHighVar(item: BillTableRow): boolean {
    return isBillRowHighVariation(item, {
      thresholdPct: this.highVariationThresholdPct,
      minCostImpact: this.highVariationMinCostImpact
    });
  }
}
