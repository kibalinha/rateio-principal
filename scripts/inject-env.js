import fs from 'fs';

// Injeta variáveis de ambiente da Vercel no index.html antes do build
const indexPath = 'index.html';
if (fs.existsSync(indexPath)) {
  let html = fs.readFileSync(indexPath, 'utf8');

  const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const supabaseKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || '';

  if (supabaseKey && supabaseKey.toLowerCase().includes('service_role')) {
    console.error('ERRO FATAL DE SEGURANÇA: Tentativa de injetar chave "service_role" no frontend! Abortando build.');
    process.exit(1);
  }

  if (supabaseUrl) {
    const safeUrl = JSON.stringify(supabaseUrl);
    html = html.replace(
      /window\.process\.env\.SUPABASE_URL\s*=\s*window\.process\.env\.SUPABASE_URL\s*\|\|\s*['"][^'"]*['"];/,
      () => `window.process.env.SUPABASE_URL = window.process.env.SUPABASE_URL || ${safeUrl};`
    );
  }

  if (supabaseKey) {
    const safeKey = JSON.stringify(supabaseKey);
    html = html.replace(
      /window\.process\.env\.SUPABASE_PUBLISHABLE_KEY\s*=\s*window\.process\.env\.SUPABASE_PUBLISHABLE_KEY\s*\|\|\s*['"][^'"]*['"];/,
      () => `window.process.env.SUPABASE_PUBLISHABLE_KEY = window.process.env.SUPABASE_PUBLISHABLE_KEY || ${safeKey};`
    );
  }

  fs.writeFileSync(indexPath, html, 'utf8');
  console.log('✓ Injeção de variáveis de ambiente no index.html concluída.');
}
