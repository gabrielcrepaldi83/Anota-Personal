# Anotaí Personal (PWA + Supabase)

Repositório pronto para hospedagem no **GitHub Pages** e empacotamento Android (**APK / AAB**) via `@bubblewrap/cli` (Trusted Web Activity).

## Arquivos incluídos
- `index.html`: Interface completa do Personal (Hoje/Agenda, Alunos & Fichas, Financeiro, Sync & Comercial), autenticação/cadastro do Personal e código de convite para o app **Tá Pago**.
- `supabase-bridge.js`: Cliente de autenticação, leitura/gravação no Supabase e assinatura em tempo real (`Realtime`).
- `manifest.json`: Manifesto PWA (`display: standalone`, ícones e metadados).
- `sw.js`: Service Worker para cache local e resiliência offline.

## Publicação no GitHub Pages
1. Envie os arquivos da raiz (`index.html`, `supabase-bridge.js`, `manifest.json`, `sw.js`, `.github/workflows/pages.yml`) para o seu repositório no GitHub.
2. Em **Settings > Pages**, selecione **GitHub Actions** (ou branch `main` / pasta `/(root)`).
3. Após publicar, você usará a URL `https://<seu-usuario>.github.io/<seu-repo>/` na etapa do **APK / AAB**.
