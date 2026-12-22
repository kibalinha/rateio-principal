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
      body: JSON.stringify([])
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

test.describe('ShopRateio - Governança, Variação ±%, Troca de Medidor e Trilha de Auditoria', () => {
  test.beforeEach(async ({ page }) => {
    await protectSupabaseWrites(page);
  });

  test('deve validar filtro de variação ±%, sub-barra de governança, modais de Troca e Trilha de Auditoria e checklist de fechamento', async ({ page, isMobile }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(err.message));

    await page.goto('/');
    await unlockAdmin(page, isMobile);

    // 1. Filtro Var. > ±30% e controles da sub-barra
    const fieldControls = page.locator('app-bill-field-controls');
    const highVarBtn = fieldControls.getByRole('button', { name: /Var\./i }).first();
    await expect(highVarBtn).toBeVisible();
    await highVarBtn.click();

    await expect(fieldControls.getByText(/Sem justificativa/i).first()).toBeVisible();
    await expect(fieldControls.getByRole('button', { name: /Copiar resumo/i }).first()).toBeVisible();
    await expect(fieldControls.getByRole('button', { name: /Revisar 1 a 1/i }).first()).toBeVisible();
    await expect(fieldControls.getByRole('button', { name: /Auditar com IA/i }).first()).toBeVisible();

    // Limite ±% e Piso em R$
    await expect(fieldControls.getByRole('button', { name: '±30%', exact: true })).toBeVisible();
    await expect(fieldControls.getByRole('button', { name: 'R$ 0', exact: true })).toBeVisible();

    // Voltar para Todas para testar botões de linha
    const allFilterBtn = fieldControls.getByRole('button', { name: /^Todas/i }).first();
    if (await allFilterBtn.isVisible().catch(() => false)) {
      await allFilterBtn.click();
    }

    // 2. Modal de Troca de Medidor (se houver lojas carregadas na tabela/cards)
    const meterSwapBtn = page
      .locator(isMobile ? 'app-bill-mobile-cards button' : 'app-bill-desktop-table button')
      .filter({ hasText: /Troca/i })
      .first();

    if (await meterSwapBtn.isVisible().catch(() => false)) {
      await meterSwapBtn.click();
      const swapModal = page.locator('app-meter-swap-modal');
      await expect(swapModal).toContainText(/Troca de Medidor no Mês/i);
      await swapModal.locator('button[aria-label*="Fechar"]').first().click();
      await expect(swapModal.locator('.fixed')).toHaveCount(0);
    }

    // 3. Modal Trilha de Auditoria na barra superior
    const auditLogBtn = page
      .locator('app-bill-top-bar button[aria-label="Abrir log de auditoria"]')
      .first();
    await expect(auditLogBtn).toBeVisible();
    await auditLogBtn.click();

    const auditModal = page.locator('app-audit-log-modal');
    await expect(auditModal).toContainText(/Trilha de Auditoria/i);
    await expect(auditModal.locator('option[value="approval_reset"]')).toHaveCount(1);
    await auditModal.locator('button[aria-label*="Fechar"]').first().click();
    await expect(auditModal.locator('.fixed')).toHaveCount(0);

    // 4. Modal Auditoria e Fechamento (Seção 6 evidência obrigatória + Aprovação em 2 Níveis)
    const closingBtn = page
      .locator('app-bill-top-bar button[title*="checklist de fechamento"]')
      .first();
    await expect(closingBtn).toBeVisible();
    await closingBtn.click();

    const checklistModal = page.locator('app-closing-checklist-modal');
    await expect(checklistModal).toContainText(/Auditoria e Fechamento do Mês/i);
    await expect(checklistModal).toContainText(/6\.\s*Evidência Obrigatória/i);
    await expect(checklistModal).toContainText(/Aprovação em 2 Níveis/i);
    await checklistModal.locator('button:has-text("✕")').first().click();
    await expect(checklistModal.locator('.fixed')).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  });
});
