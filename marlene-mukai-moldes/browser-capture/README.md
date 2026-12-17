# Captura pelo navegador — alternativa ao HTTP 403

O coletor agora tenta primeiro a API REST pública do WordPress, que pode listar artigos publicados em lotes. Se essa API não estiver disponível, usa páginas públicas e paginação. A coleta acontece no navegador do usuário, não no servidor do GitHub.

## Execução no Android

1. Abra no Chrome ou Firefox uma destas páginas públicas:
   - https://marlenemukaimoldeinfantil.com.br/indice-com-todo-conteudo-do-site-em-ordem/
   - https://marlenemukaimoldeinfantil.com.br/category/modelagem/
   - https://marlenemukaimoldeinfantil.com.br/tag/molde-gratuito/
   - https://marlenemukaimoldeinfantil.com.br/tag/modelagem-gratuita/
2. Crie um favorito (marcador) qualquer e edite o endereço para conter, em uma única linha:

```javascript
javascript:(()=>{const s=document.createElement('script');s.src='https://raw.githubusercontent.com/loay94an/A.m/marlene-mukai-archive/marlene-mukai-moldes/browser-capture/capture.js';document.body.appendChild(s)})()
```

3. Volte à página pública e execute o favorito. Em alguns navegadores Android, é necessário digitar o nome do favorito na barra de endereços e selecioná-lo.
4. Aguarde a mensagem de conclusão e o arquivo `marlene-mukai-captura-browser.zip`.
5. Envie o ZIP nesta conversa. O próximo passo é validar os arquivos, classificar, converter imagens para PDFs de referência, manter PDFs originais separados e gerar o pacote final.

## O que a ferramenta faz

- Consulta a API REST pública do WordPress quando ela está habilitada, percorrendo páginas de artigos publicados (limite de 500 artigos por execução).
- Se a API não estiver disponível, tenta percorrer páginas públicas de listagem.
- Salva conteúdo HTML, imagens e PDFs do mesmo domínio em pastas por tipo de roupa.
- Cria `CATALOGO/relatorio.json` com páginas, recursos baixados e falhas.
- Ignora páginas cujo texto indica conteúdo exclusivo/assinatura.
- Não cria ZIP vazio se nenhum arquivo de imagem/PDF puder ser obtido.

## Limites

- Apenas material público que o navegador consegue abrir normalmente; sem contornar login, CAPTCHA, assinatura, bloqueio ou 403.
- Arquivos hospedados em domínios externos não são baixados automaticamente.
- Imagens são preservadas بالدقة المتاحة. PDF المرجعي الناتج من صورة لا يعني أن المقاس 1:1؛ يجب التحقق من مقياس الطباعة قبل اعتباره قالبًا بالحجم الحقيقي.
