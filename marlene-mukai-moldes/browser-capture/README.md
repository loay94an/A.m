# Captura pelo navegador (solução para HTTP 403 no GitHub Actions)

O site pode recusar requisições feitas por servidores automatizados, mesmo quando as páginas públicas abrem normalmente no navegador. Esta ferramenta executa a coleta **na própria página aberta pelo usuário**, usando a sessão normal do navegador. Ela não contorna login, assinatura, CAPTCHA, bloqueios ou controles de acesso.

## Como usar no Android

1. Abra no Chrome ou Firefox uma página pública que funcione normalmente, por exemplo:
   - https://marlenemukaimoldeinfantil.com.br/tag/modelagem-gratuita/
   - https://marlenemukaimoldeinfantil.com.br/tag/molde-gratuito/
   - https://marlenemukaimoldeinfantil.com.br/category/modelagem/
2. Crie um favorito (marcador) qualquer.
3. Edite o favorito e substitua o endereço pelo conteúdo abaixo, em uma única linha:

```javascript
javascript:(()=>{const s=document.createElement('script');s.src='https://raw.githubusercontent.com/loay94an/A.m/marlene-mukai-archive/marlene-mukai-moldes/browser-capture/capture.js';document.body.appendChild(s)})()
```

4. Com a página pública aberta, digite o nome do favorito na barra de endereços e toque no favorito sugerido. Se o navegador bloquear bookmarklets, use Firefox com suporte a extensões ou abra a página no computador e execute o favorito.
5. Aguarde o arquivo `marlene-mukai-captura-browser.zip` ser gerado. A ferramenta coleta as páginas públicas vinculadas ao arquivo de listagem e as imagens/PDFs do mesmo domínio. Ela registra falhas HTTP no relatório.
6. Envie esse ZIP aqui ou coloque-o em uma pasta de entrada e execute `scripts/import_saved_pages.py` conforme o README principal.

## Limites importantes

- Somente conteúdo público acessível normalmente no navegador.
- Páginas que indicam conteúdo exclusivo/assinatura são ignoradas.
- Não há tentativa de resolver CAPTCHA, autenticar automaticamente, falsificar identidade ou contornar 403.
- A coleta depende de a página e os arquivos abrirem na sua sessão. Respostas 403/404 são registradas, não contornadas.
- A ferramenta captura imagens em sua resolução disponível; PDFs originais são mantidos. PDFs criados posteriormente a partir de imagens são referências, não garantia de escala física 1:1.
- Para coletar todo o catálogo, execute-a em cada uma das páginas de listagem pública acima. Os ZIPs podem ser reunidos antes da importação.
