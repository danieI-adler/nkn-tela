# NKN Voice

Aplicativo web estático de transmissão de tela e voz P2P (WebRTC Mesh) para grupos pequenos (2 a 5 amigos), feito para rodar 100% no navegador sem backend próprio, usando `trystero` para signaling serverless.

## Como rodar localmente

Como o projeto utiliza módulos ES (`type="module"`), sirva a pasta por HTTP local:

```bash
# Usando Node.js
npx serve .

# Ou usando Python
python -m http.server 8080
```

Abra `http://localhost:8080` (ou a porta exibida) no navegador.

## Como publicar no GitHub Pages

1. Crie um repositório no GitHub e envie o conteúdo desta pasta (`nkn-voice`) para a branch `main`.
2. No repositório do GitHub, acesse **Settings > Pages**.
3. Em **Build and deployment > Source**, selecione **GitHub Actions**.
4. A cada push na branch `main`, o workflow `.github/workflows/deploy.yml` publicará o site automaticamente.

## Como usar

- Ao abrir o site (ou um link como `/#minha-sala`), você já entra direto na sala sem tela de login.
- Clique em **Copiar Link** para enviar o convite direto aos amigos.
- Edite seu apelido ou o nome da sala diretamente no cabeçalho.
- Use o dock inferior para mutar microfone, silenciar áudio geral, trocar o microfone ou compartilhar a tela (720p, 1080p, 1440p; 30fps ou 60fps; 2.5, 6 ou 10 Mbps).

## Servidor TURN gratuito (NAT restrito / CGNAT)

Por padrão, o app usa servidores STUN públicos do Google e da Cloudflare. Caso algum participante esteja atrás de NAT simétrico ou CGNAT e a conexão fique travada em **Conectando** ou **Falha ICE**, configure um servidor TURN gratuito:

- **Metered.ca (Open Relay / Free Tier):** crie uma conta gratuita em `https://www.metered.ca/tools/openrelay/`, copie as URLs (`turn:...` / `turns:...`), `username` e `credential`.
- **Cloudflare Calls TURN:** gere credenciais TURN gratuitas pelo painel do Cloudflare Calls (`https://developers.cloudflare.com/calls/turn/`).

Cole as credenciais em **ICE / TURN** no aplicativo; elas ficam salvas apenas no `localStorage` do seu navegador.
