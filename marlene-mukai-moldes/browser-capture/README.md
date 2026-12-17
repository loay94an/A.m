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
4. Aguarde o indicador terminar e o arquivo `marlene-mukai-captura-browser.zip` ser salvo. Repita a execução no segundo domínio; mantenha os dois ZIPs separados até a deduplicação, preservando em cada registro o domínio e a URL de origem.
5. Envie o ZIP nesta conversa para inspeção e montagem do pacote final.

## Padrão de coleta de cada modelo

O PDF enviado como exemplo, **“Roupão, robe ou kimono unissex com gola inteira”**, define o padrão de completude. Um modelo não é considerado coletado apenas por ter sua foto de capa.

Para cada publicação gratuita, reunir em conjunto, sempre que estiverem publicamente disponíveis:

- Foto(s) da peça pronta / imagem de apresentação.
- Todos os desenhos, diagramas e imagens originais do molde.
- Todas as páginas e variações de tamanho incluídas no material.
- Instruções e descrição que acompanham o molde.
- O PDF original integral, sem substituir suas páginas por uma imagem de capa.
- Título do modelo, URL exata da publicação e categoria da roupa.

Se o molde estiver publicado como um PDF de várias páginas, preservar o PDF completo como arquivo principal. As imagens individuais da página também devem ser baixadas quando o site as publicar separadamente. Não descartar páginas finais que contenham peças, tamanhos ou instruções relevantes. Não converter nem redesenhar o molde como substituto do original.

## O que o coletor captura

- API REST pública do WordPress com paginação de artigos publicados (limite de 1.200).
- Fallback por `wp-sitemap.xml`, `sitemap_index.xml` e sitemaps de posts.
- Fallback final por páginas públicas de índice, incluindo `/?p=cal` no segundo domínio oficial.\n- Se `fetch` for bloqueado, tenta abrir a página em um `iframe` same-origin e ler o DOM renderizado pelo próprio navegador; se houver desafio/CAPTCHA, registra falha e não tenta contorná-lo.\n- Captura e enfileira links de artigos encontrados nos cartões de índice para tentar recuperar o conteúdo completo, não apenas as miniaturas.
- Novo modo de recuperação: captura diretamente do DOM já renderizado os cartões, imagens e links visíveis do índice antes de depender do fetch de cada artigo. Assim, mesmo que a leitura de artigos retorne erro, os recursos efetivamente exibidos no navegador podem ser preservados como material parcial, identificados separadamente no relatório.
- Captura de imagens em `src`, `data-src`, `data-lazy-src`, `data-original`, `srcset` e `data-srcset`, além de imagens destacadas do WordPress.
- Captura também links diretos para imagens em resolução maior, imagens de fundo CSS e PDFs incorporados em `iframe`, `embed` ou `object`, além de links PDF comuns.
- Mantém o PDF original integral como arquivo principal quando publicado; imagens de capa não substituem páginas internas do molde.
- Reescrita dos links de mídia para caminhos locais dentro do ZIP, para que o importador offline consiga relacionar cada página com seus arquivos.
- Organização por categoria e relatório JSON com URLs, falhas e contagem de downloads.
- Padrão de completude: registrar a peça de apresentação, todos os diagramas/páginas e grades de tamanho disponíveis, instruções, PDF integral, título e URL de origem. Uma foto isolada não conta como modelo completo.
- Exclusão de páginas que contenham marcadores explícitos de conteúdo para assinantes.

## Limites importantes

- Somente conteúdo público que o navegador consegue abrir normalmente. Não contorna login, CAPTCHA, assinatura, bloqueio ou HTTP 403.
- Apenas arquivos de mídia hospedados no mesmo domínio são baixados automaticamente.
- Um PDF criado posteriormente a partir de imagem é apenas uma referência imprimível. Não se declara escala física 1:1 sem uma medida conhecida e verificação de impressão.
- A captura depende de executar o favorito no navegador. O GitHub Actions não conseguiu baixar o site diretamente devido a respostas HTTP 403.
