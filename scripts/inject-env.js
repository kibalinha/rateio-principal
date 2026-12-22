import fs from 'fs';

function isServiceRoleKey(key) {
  if (!key || typeof key !== 'string') return false;
  const trimmed = key.trim();
  if (trimmed.toLowerCase().includes('service_role')) return true;
  if (trimmed.startsWith('eyJ') && trimmed.includes('.')) {
    try {
      const parts = trimmed.split('.');
      if (parts.length >= 2) {
        const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
        const decoded = Buffer.from(padded, 'base64').toString('utf8');
        const payload = JSON.parse(decoded);
        if (payload?.role === 'service_role' || decoded.includes('service_role')) {
          return true;
        }
      }
    } catch {
      // Ignora tokens malformados fora do formato JWT padrão
    }
  }
  return false;
}

// Injeta variáveis de ambiente da Vercel no index.html antes do build
const indexPath = 'index.html';
if (fs.existsSync(indexPath)) {
  let html = fs.readFileSync(indexPath, 'utf8');

  const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const supabaseKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || '';

  if (isServiceRoleKey(supabaseKey)) {
    console.error('ERRO FATAL DE SEGURANÇA: Tentativa de injetar chave "service_role" no frontend! Abortando build.');
    process.exit(1);
  }

  if (supabaseUrl) {
    const safeUrl = JSON.stringify(supabaseUrl);
    html = html.replace(
      /window\.process\.env\.SUPABASE_URL\s*=\s*window\.process\.env\.SUPABASE_URL\s*\|\|\s*['"][^'"]*['"];/,
      () => `window.process.env.SUPABASE_URL = window.process.env.SUPABASE_URL || ${safeUrl};`
    );
    html = html.replace(
      /window\.process\.env\.NEXT_PUBLIC_SUPABASE_URL\s*=\s*window\.process\.env\.NEXT_PUBLIC_SUPABASE_URL\s*\|\|\s*['"][^'"]*['"];/,
      () => `window.process.env.NEXT_PUBLIC_SUPABASE_URL = window.process.env.NEXT_PUBLIC_SUPABASE_URL || ${safeUrl};`
    );
  }

  if (supabaseKey) {
    const safeKey = JSON.stringify(supabaseKey);
    html = html.replace(
      /window\.process\.env\.SUPABASE_PUBLISHABLE_KEY\s*=\s*window\.process\.env\.SUPABASE_PUBLISHABLE_KEY\s*\|\|\s*['"][^'"]*['"];/,
      () => `window.process.env.SUPABASE_PUBLISHABLE_KEY = window.process.env.SUPABASE_PUBLISHABLE_KEY || ${safeKey};`
    );
    html = html.replace(
      /window\.process\.env\.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY\s*=\s*window\.process\.env\.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY\s*\|\|\s*['"][^'"]*['"];/,
      () => `window.process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = window.process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || ${safeKey};`
    );
  }

  const adminPassword = process.env.ADMIN_PASSWORD || '';
  const adminEmails = process.env.ADMIN_EMAILS || '';

  if (adminPassword) {
    const safeAdminPassword = JSON.stringify(adminPassword);
    html = html.replace(
      /window\.__env\.ADMIN_PASSWORD\s*=\s*window\.__env\.ADMIN_PASSWORD\s*\|\|\s*['"][^'"]*['"];/,
      () => `window.__env.ADMIN_PASSWORD = window.__env.ADMIN_PASSWORD || ${safeAdminPassword};`
    );
  }

  if (adminEmails) {
    const safeAdminEmails = JSON.stringify(adminEmails);
    html = html.replace(
      /window\.__env\.ADMIN_EMAILS\s*=\s*window\.__env\.ADMIN_EMAILS\s*\|\|\s*['"][^'"]*['"];/,
      () => `window.__env.ADMIN_EMAILS = window.__env.ADMIN_EMAILS || ${safeAdminEmails};`
    );
  }

  fs.writeFileSync(indexPath, html, 'utf8');
  console.log('✓ Injeção de variáveis de ambiente no index.html concluída.');
}
