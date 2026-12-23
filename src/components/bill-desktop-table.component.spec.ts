import '@angular/compiler';
import { describe, it, expect, vi } from 'vitest';
import { BillDesktopTableComponent } from './bill-desktop-table.component';

function createInputEvent(value: string): Event {
  return { target: { value } } as unknown as Event;
}

function createKeyEvent(value = ''): { event: Event; input: { value: string; blur: ReturnType<typeof vi.fn> } } {
  const input = { value, blur: vi.fn() };
  const event = {
    target: input,
    preventDefault: vi.fn()
  } as unknown as Event;
  return { event, input };
}

describe('BillDesktopTableComponent draft-and-commit', () => {
  it('não emite readingChange enquanto o usuário digita e confirma apenas no blur', () => {
    const comp = new BillDesktopTableComponent();
    const emitted: unknown[] = [];
    comp.readingChange.subscribe(e => emitted.push(e));

    comp.startDraft('s1', 'virtual', undefined);
    expect(comp.getDraftDisplayValue('s1', 'virtual', undefined)).toBe('');

    comp.onDraftInput(createInputEvent('1'));
    comp.onDraftInput(createInputEvent('15'));
    comp.onDraftInput(createInputEvent('150'));

    expect(emitted).toHaveLength(0);
    expect(comp.getDraftDisplayValue('s1', 'virtual', undefined)).toBe('150');

    comp.commitDraft('s1', 'virtual');
    expect(emitted).toEqual([{ storeId: 's1', field: 'virtual', value: '150' }]);
    expect(comp.getDraftDisplayValue('s1', 'virtual', 150)).toBe('150');
  });

  it('confirma com Enter sem duplicar emissão no blur subsequente', () => {
    const comp = new BillDesktopTableComponent();
    const changes: unknown[] = [];
    const blurs: string[] = [];
    comp.readingChange.subscribe(e => changes.push(e));
    comp.readingBlur.subscribe(id => blurs.push(id));

    comp.startDraft('s1', 'reading', 100);
    comp.onDraftInput(createInputEvent('1250'));

    const { event, input } = createKeyEvent('1250');
    comp.onDraftEnter('s1', 'reading', event);

    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(input.blur).toHaveBeenCalledOnce();
    expect(changes).toEqual([{ storeId: 's1', field: 'reading', value: '1250' }]);
    expect(blurs).toEqual(['s1']);

    // Blur disparado logo após input.blur() não deve repetir readingBlur nem readingChange
    comp.commitDraft('s1', 'reading');
    expect(changes).toHaveLength(1);
    expect(blurs).toHaveLength(1);
  });

  it('cancela alteração com Escape restaurando valor original sem emitir eventos', () => {
    const comp = new BillDesktopTableComponent();
    const changes: unknown[] = [];
    const blurs: string[] = [];
    comp.readingChange.subscribe(e => changes.push(e));
    comp.readingBlur.subscribe(id => blurs.push(id));

    comp.startDraft('s1', 'reading', 200);
    comp.onDraftInput(createInputEvent('9999'));

    const { event, input } = createKeyEvent('9999');
    comp.onDraftEscape('s1', 'reading', 200, event);

    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(input.value).toBe('200');
    expect(input.blur).toHaveBeenCalledOnce();

    comp.commitDraft('s1', 'reading');
    expect(changes).toHaveLength(0);
    expect(blurs).toHaveLength(0);
  });

  it('não emite readingChange se o valor não mudou', () => {
    const comp = new BillDesktopTableComponent();
    const changes: unknown[] = [];
    comp.readingChange.subscribe(e => changes.push(e));

    comp.startDraft('s1', 'virtual', 50);
    comp.commitDraft('s1', 'virtual');

    expect(changes).toHaveLength(0);
  });

  it('permite limpar virtual enviando string vazia ao confirmar', () => {
    const comp = new BillDesktopTableComponent();
    const changes: unknown[] = [];
    comp.readingChange.subscribe(e => changes.push(e));

    comp.startDraft('s1', 'virtual', 150);
    comp.onDraftInput(createInputEvent(''));
    comp.commitDraft('s1', 'virtual');

    expect(changes).toEqual([{ storeId: 's1', field: 'virtual', value: '' }]);
  });

  it('limpa o rascunho quando uma colagem multilinha é tratada pelo pai', () => {
    const comp = new BillDesktopTableComponent();
    const pasted: unknown[] = [];
    comp.pasteCell.subscribe(e => {
      pasted.push(e);
      Object.defineProperty(e.event, 'defaultPrevented', { value: true });
    });

    comp.startDraft('s1', 'virtual', 10);
    comp.onDraftInput(createInputEvent('99'));

    const pasteEvent = { defaultPrevented: false } as unknown as ClipboardEvent;
    comp.onDraftPaste(pasteEvent, 's1', 'virtual');

    expect(pasted).toHaveLength(1);
    expect(comp.getDraftDisplayValue('s1', 'virtual', 300)).toBe('300');
  });

  it('limpa flag skipNextReadingBlurKey ao focar novamente a mesma célula', () => {
    const comp = new BillDesktopTableComponent();
    const blurs: string[] = [];
    comp.readingBlur.subscribe(id => blurs.push(id));

    comp.startDraft('s1', 'reading', 10);
    const { event } = createKeyEvent('10');
    comp.onDraftEnter('s1', 'reading', event);
    expect(blurs).toHaveLength(1);

    // Simula caso em que o blur sintético não ocorreu, mas o usuário volta ao campo
    comp.startDraft('s1', 'reading', 10);
    comp.commitDraft('s1', 'reading');
    expect(blurs).toHaveLength(2);
  });
});
