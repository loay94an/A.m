# Captura pelo navegador — alternativa ao HTTP 403

O coletor roda no navegador do usuário, onde as páginas públicas podem ser abertas normalmente. Ele tenta a API REST pública do WordPress; se não funcionar, percorre os sitemaps públicos e depois índices públicos como alternativa.

## Execução no Android

1. Abra no Chrome ou Firefox uma página pública:
   - https://marlenemukaimoldeinfantil.com.br/indice-com-todo-conteudo-do-site-em-ordem/
   - https://marlenemukaimoldeinfantil.com.br/category/modelagem/
   - https://marlenemukaimoldeinfantil.com.br/tag/molde-gratuito/
2. Crie um favorito e edite o endereço para conter, em uma única linha:

```javascript
javascript:(()=>{const s=document.createElement('script');s.src='https://raw.githubusercontent.com/loay94an/A.m/marlene-mukai-archive/marlene-mukai-moldes/browser-capture/capture.js';document.body.appendChild(s)})()
```

3. Volte à página do site e execute o favorito. Em alguns navegadores Android, digite o nome do favorito na barra de endereços e selecione-o.
4. Aguarde o indicador terminar e o arquivo `marlene-mukai-captura-browser.zip` ser salvo.
5. Envie o ZIP nesta conversa para inspeção e montagem do pacote final.

## O que foi ampliado

- API REST pública do WordPress com paginação de artigos publicados (limite de 1.200).
- Fallback por `wp-sitemap.xml`, `sitemap_index.xml` e sitemaps de posts.
- Fallback final por páginas públicas de índice.
- Captura de imagens em `src`, `data-src`, `data-lazy-src`, `data-original`, `srcset` e `data-srcset`, além de imagens destacadas do WordPress e links PDF.
- Reescrita dos links de mídia para caminhos locais dentro do ZIP, para que o importador offline consiga relacionar cada página com seus arquivos.
- Organização por categoria e relatório JSON com URLs, falhas e contagem de downloads.
- Exclusão de páginas que contenham marcadores explícitos de conteúdo para assinantes.

## Limites importantes

- Somente conteúdo público que o navegador consegue abrir normalmente. Não contorna login, CAPTCHA, assinatura, bloqueio ou HTTP 403.
- Apenas arquivos de mídia hospedados no mesmo domínio são baixados automaticamente.
- Um PDF criado posteriormente a partir de imagem é apenas uma referência imprimível. Não se declara escala física 1:1 sem uma medida conhecida e verificação de impressão.
- A captura depende de executar o favorito no navegador. O GitHub Actions não conseguiu baixar o site diretamente devido a respostas HTTP 403.
## Objetivo do arquivo (escopo confirmado)

O objetivo principal é **baixar e organizar os desenhos, diagramas e imagens originais dos moldes gratuitos** publicados nas páginas públicas do site. Não é necessário converter cada imagem em um molde PDF em escala 1:1.

Para cada artigo gratuito, preservar quando disponível:
- imagens do molde em sua melhor resolução publicada (incluindo variantes de `srcset`, lazy-load e imagem destacada);
- demais imagens explicativas relevantes do artigo;
- nome do modelo, URL da página e categoria de roupa;
- PDF original, se houver.

Organizar os arquivos por tipo de roupa e manter um índice que associe cada imagem ao artigo de origem. PDFs de referência derivados de imagens são opcionais e não substituem os desenhos originais.
