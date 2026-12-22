import { test, expect, Page } from '@playwright/test';

async function protectSupabaseWrites(page: Page) {
  await page.route('**/*.supabase.co/**', async route => {
    const method = route.request().method().toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([]),
    });
  });
}

async function unlockAdmin(page: Page, isMobile: boolean) {
  if (isMobile) {
    const moreBtn = page.locator('nav.md\\:hidden').getByRole('button', { name: /mais/i });
    if (await moreBtn.isVisible().catch(() => false)) {
      await moreBtn.click();
    } else {
      await page.locator('header button[title="Abrir menu"]').click();
    }
  }

  const roleSelect = page.locator('aside select').filter({ has: page.locator('option[value="ADM"]') }).first();
  await expect(roleSelect).toBeVisible();
  await roleSelect.selectOption('ADM');

  const pwdInput = page.locator('input[type="password"]').filter({ visible: true }).first();
  await expect(pwdInput).toBeVisible();
  await pwdInput.fill('admin123');
  await page.getByRole('button', { name: /confirmar|entrar|desbloquear/i }).filter({ visible: true }).first().click();
  await expect(roleSelect).toHaveValue('ADM');

  if (isMobile) {
    const closeDrawer = page.locator('header button[title="Abrir menu"]');
    if (await closeDrawer.isVisible().catch(() => false)) {
      await closeDrawer.click();
    }
  }
}

test.describe('ShopRateio - Auditoria Completa (Tema, Perfis, Modais, Dashboard, Lojas e Relatórios)', () => {
  test.beforeEach(async ({ page }) => {
    await protectSupabaseWrites(page);
  });

  test('deve alternar tema Claro/Escuro e validar bloqueio de senha ADM + retorno para TEC', async ({ page, isMobile }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    await page.goto('/');
    await expect(page.getByText(/ShopRateio/i).filter({ visible: true }).first()).toBeVisible();

    // Alternância de tema claro/escuro
    const themeToggle = isMobile
      ? page.locator('header button[title*="Modo"]').first()
      : page.locator('aside button[title*="modo escuro"], aside button[title*="Modo"]').first();

    await expect(themeToggle).toBeVisible();
    const initialDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
    await themeToggle.click();
    await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(!initialDark);
    await themeToggle.click();
    await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(initialDark);

    // Tentativa de senha incorreta no modal de ADM
    if (isMobile) {
      await page.locator('nav.md\\:hidden').getByRole('button', { name: /mais/i }).click();
    }
    const roleSelect = page.locator('aside select').filter({ has: page.locator('option[value="ADM"]') }).first();
    await roleSelect.selectOption('ADM');

    const pwdInput = page.locator('input[type="password"]').filter({ visible: true }).first();
    await pwdInput.fill('senha-errada');
    await page.getByRole('button', { name: 'Entrar' }).click();
    await expect(page.getByText(/Senha incorreta/i)).toBeVisible();

    // Desbloqueio correto e troca para VIS -> TEC
    await pwdInput.fill('admin123');
    await page.getByRole('button', { name: 'Entrar' }).click();
    await expect(roleSelect).toHaveValue('ADM');

    await roleSelect.selectOption('VIS');
    await expect(roleSelect).toHaveValue('VIS');

    await roleSelect.selectOption('TEC');
    await expect(roleSelect).toHaveValue('TEC');
    await expect(page.locator('aside').getByRole('button', { name: /Lojas/i })).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  });

  test('deve testar Custos/AC/Sobremedição, Gás 100% Rateável e modais da Calculadora', async ({ page, isMobile }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    await page.goto('/');
    await unlockAdmin(page, isMobile);

    // Abrir configuração no mobile se recolhida
    const configScope = page.locator('app-bill-utility-config');
    const addCostBtn = configScope.getByRole('button', { name: '+ Item' }).first();
    if (!(await addCostBtn.isVisible().catch(() => false))) {
      const toggleConfigBtn = page.getByRole('button', { name: /Configuração/i }).filter({ visible: true }).first();
      if (await toggleConfigBtn.isVisible().catch(() => false)) {
        await toggleConfigBtn.click();
      }
    }
    await expect(addCostBtn).toBeVisible();

    // Adicionar item de custo
    const costInputsBefore = await configScope.locator('input[type="number"]').count();
    await addCostBtn.click();
    await expect(configScope.locator('input[type="number"]')).toHaveCount(costInputsBefore + 1);

    // Alerta de Sobremedição via Ar Condicionado no desktop
    if (!isMobile) {
      const acInput = page.locator('app-bill-footer-summary input[type="text"]').first();
      await expect(acInput).toBeVisible();
      const prevAc = await acInput.inputValue();
      await acInput.fill('99999999');
      await acInput.blur();
      await expect(page.locator('app-bill-footer-summary [role="alert"]')).toContainText(/Sobremedição/i);
      await acInput.fill(prevAc || '0');
      await acInput.blur();
    }

    // Gás e alternância de 100% Rateável
    await page.locator('app-bill-top-bar').getByRole('button', { name: /Gás/i }).first().click();
    const gasToggleBtn = page.getByRole('button', { name: /100% Rateável|Ativar 100%/i }).filter({ visible: true }).first();
    if (await gasToggleBtn.isVisible().catch(() => false)) {
      await gasToggleBtn.click();
      await gasToggleBtn.click();
    }

    // Voltar para Energia
    await page.locator('app-bill-top-bar').getByRole('button', { name: /Energia/i }).first().click();

    // Modais administrativos: Auditoria/Checklist, Qualidade OCR, Importação Excel, Lista do Mês Anterior
    const auditBtn = page.locator('app-bill-top-bar button').filter({ hasText: /Auditoria/i }).first();
    await auditBtn.click();
    await expect(page.locator('app-closing-checklist-modal')).toContainText(/Auditoria e Fechamento do Mês/i);
    await page.locator('app-closing-checklist-modal button:has-text("✕")').first().click();
    await expect(page.locator('app-closing-checklist-modal .fixed')).toHaveCount(0);

    const ocrQualBtn = page.locator('app-bill-top-bar button[title*="taxa de acerto do OCR"]').first();
    await ocrQualBtn.click();
    await expect(page.locator('app-ocr-quality-panel')).toContainText(/Qualidade do OCR/i);
    await page.locator('app-ocr-quality-panel button:has-text("✕")').first().click();
    await expect(page.locator('app-ocr-quality-panel .fixed')).toHaveCount(0);

    const importBtn = page.locator('app-bill-field-controls button').filter({ hasText: /Importar/i }).first();
    await importBtn.click();
    await expect(page.locator('app-excel-import-modal')).toContainText(/Importar Planilha/i);
    await page.locator('app-excel-import-modal button[aria-label="Fechar"]').first().click();
    await expect(page.locator('app-excel-import-modal .fixed')).toHaveCount(0);

    const prevAuditBtn = page.locator('app-bill-field-controls button:has-text("Ver Lista")').first();
    if (await prevAuditBtn.isVisible().catch(() => false)) {
      await prevAuditBtn.click();
      await expect(page.locator('app-prev-month-audit-modal')).toContainText(/Conferência vs Mês Anterior/i);
      await page.locator('app-prev-month-audit-modal button:has-text("Já Lidas")').click();
      await page.locator('app-prev-month-audit-modal button:has-text("✕")').first().click();
      await expect(page.locator('app-prev-month-audit-modal .fixed')).toHaveCount(0);
    }

    // Modais de linha no desktop caso existam lojas carregadas
    if (!isMobile) {
      const firstRow = page.locator('app-bill-desktop-table tbody tr[id^="store-row-"]').first();
      const hasRows = await firstRow.waitFor({ state: 'visible', timeout: 8000 }).then(() => true).catch(() => false);
      if (hasRows) {
        // Espelho / Comprovante
        await firstRow.locator('button:has-text("Espelho")').click();
        await expect(page.locator('app-store-voucher-modal')).toContainText(/Espelho Individual do Lojista/i);
        await page.locator('app-store-voucher-modal button:has-text("✕")').first().click();
        await expect(page.locator('app-store-voucher-modal .fixed')).toHaveCount(0);

        // Nota de Campo (se botão + nota estiver presente)
        const plusNoteBtn = firstRow.locator('button:has-text("+ nota")');
        if (await plusNoteBtn.isVisible().catch(() => false)) {
          await plusNoteBtn.scrollIntoViewIfNeeded();
          await plusNoteBtn.click();
          await expect(page.locator('app-bill-note-modal')).toContainText(/Observação de Campo/i);
          await page.locator('app-bill-note-modal button:has-text("Cancelar")').click();
          await expect(page.locator('app-bill-note-modal .fixed')).toHaveCount(0);
        }

        // Justificativa Rápida
        const justifyBtn = firstRow.locator('button:has-text("Justificar")');
        if (await justifyBtn.isVisible().catch(() => false)) {
          await justifyBtn.click();
          await expect(page.locator('app-quick-justify-modal')).toContainText(/Selecione o motivo da justificativa/i);
          await page.locator('app-quick-justify-modal button:has-text("Cancelar")').click();
          await expect(page.locator('app-quick-justify-modal .fixed')).toHaveCount(0);
        }

        // Anomalia de Leitura (digitar 1 quando leitura anterior > 1)
        const readingInput = firstRow.locator('input[id^="reading-input-"]');
        const prevVal = await readingInput.inputValue();
        await readingInput.fill('1');
        await readingInput.blur();
        const anomalyModal = page.locator('app-anomaly-modal .fixed');
        if (await anomalyModal.isVisible({ timeout: 1500 }).catch(() => false)) {
          await page.locator('app-anomaly-modal button:has-text("Conferir")').click();
          await expect(anomalyModal).toHaveCount(0);
        }
        await readingInput.fill(prevVal);
        await readingInput.blur();
      }
    }

    expect(pageErrors).toEqual([]);
  });

  test('deve navegar e operar Dashboard, Gestão de Lojas (ADM) e Relatórios por Loja sem erros', async ({ page, isMobile }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    await page.goto('/');
    await unlockAdmin(page, isMobile);

    const navScope = isMobile ? page.locator('nav.md\\:hidden') : page.locator('aside');

    // 1. Dashboard (Anual -> Mensal, Luz -> Água -> Gás)
    await navScope.getByRole('button', { name: /Dashboard/i }).first().click();
    await expect(page.getByRole('heading', { name: /Visão Geral/i })).toBeVisible({ timeout: 15000 });
    await expect(page.locator('app-dashboard')).toBeVisible({ timeout: 15000 });
    await page.locator('app-dashboard').getByRole('button', { name: 'Mensal' }).click();
    await page.locator('app-dashboard').getByRole('button', { name: /Água/i }).click();
    await page.locator('app-dashboard').getByRole('button', { name: /Gás/i }).click();
    await page.locator('app-dashboard').getByRole('button', { name: 'Anual' }).click();

    // 2. Gestão de Lojas (criar loja simulada, alternar abas e filtro Só ADM)
    await navScope.getByRole('button', { name: /Lojas/i }).first().click();
    await expect(page.getByRole('heading', { name: /Gestão de Lojas/i })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/Carregando Gestão de Lojas/i)).toHaveCount(0, { timeout: 20000 });

    await page.locator('app-store-manager').getByRole('button', { name: '+ Adicionar Loja', exact: true }).click();
    await page.locator('app-store-manager input[placeholder*="1020"]').fill('E2E-901');
    await page.locator('app-store-manager input[placeholder*="Burger King"]').fill('LOJA E2E TESTE');
    await page.locator('app-store-manager').getByRole('button', { name: /Cadastrar Loja/i }).click();
    await expect(page.locator('app-store-manager').getByText('LOJA E2E TESTE').first()).toBeVisible();

    await expect(page.locator('app-store-manager').getByRole('button', { name: /Só ADM/i }).first()).toBeVisible();
    await page.locator('app-store-manager').getByRole('button', { name: /Todas/i }).first().click();
    await page.locator('app-store-manager').getByRole('button', { name: /Ativas/i }).first().click();

    // 3. Relatório por Loja (filtros, próxima loja, utilidades, exportação)
    await navScope.getByRole('button', { name: /Relatório/i }).first().click();
    await expect(page.getByRole('heading', { name: /Relatório por Loja/i })).toBeVisible({ timeout: 15000 });
    await expect(page.locator('app-store-report')).toBeVisible({ timeout: 15000 });

    const nextBtn = page.locator('app-store-report').getByRole('button', { name: /Próxima|▶/i }).first();
    if ((await nextBtn.isVisible().catch(() => false)) && (await nextBtn.isEnabled().catch(() => false))) {
      await nextBtn.click();
    }
    await page.locator('app-store-report').getByRole('button', { name: /Água/i }).click();
    await page.locator('app-store-report').getByRole('button', { name: /Luz/i }).click();

    expect(pageErrors).toEqual([]);
  });
});
