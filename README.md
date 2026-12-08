# Focus Keeper 2.8

Faz os sites acharem que a aba está sempre visível e em foco. Vídeos, lives e aulas continuam rodando quando você troca de aba, minimiza o Chrome ou clica em outro programa.

## Instalar (modo desenvolvedor)

1. Extraia o zip numa pasta que você não vá apagar.
2. Abra `chrome://extensions` e ligue **Modo do desenvolvedor** (canto superior direito).
3. Clique em **Carregar sem compactação** e escolha a pasta `focus-keeper`.
4. Fixe o ícone na barra. Abas que já estavam abertas precisam ser recarregadas uma vez.

Funciona em Chrome, Edge e Brave (versão 120 ou mais nova).

## O que ela esconde do site

| Recurso | Como funciona |
|---|---|
| Troca de aba e minimizar | `document.hidden`, `visibilityState` e `webkitHidden` sempre dizem "visível"; o evento `visibilitychange` não chega ao site. |
| Perda de foco da janela | `document.hasFocus()` sempre `true`; `blur`/`focus` da janela são bloqueados, e também o `blur` que o campo de texto recebe só porque a janela perdeu o foco. O blur normal entre campos continua funcionando. |
| Manter player rodando | Com a aba escondida, o Chrome para o `requestAnimationFrame` e o `requestVideoFrameCallback`. A extensão os mantém a ~30 fps usando um relógio em Web Worker, que não sofre o limite de 1 vez por segundo das abas em segundo plano. Se o site proibir workers, usa timers normais. |
| Congelamento da aba | Bloqueia os eventos `freeze`/`resume`. |
| Não descarregar a aba | Marca a aba como não descartável, para o Chrome não liberá-la da memória. |
| Mouse saindo da página | (desligado por padrão) bloqueia `mouseleave`/`mouseout` quando o cursor sai da janela. |

Também funciona dentro de players embutidos de outros domínios (iframes), e a decisão de ligar ou não é sempre pelo site da aba principal. Na telinha vale para todo site que não esteja nas exceções.

## Telinha flutuante (Alt+J)

`Alt+J` mostra e esconde uma telinha com um mini navegador por cima da página (também pelo botão "Telinha flutuante" no popup). O Alt+J já vem configurado e também funciona mesmo que o Chrome não tenha registrado o atalho (por exemplo, quando a extensão foi atualizada em vez de instalada do zero, ou outra extensão já usa Alt+J): a própria página captura a tecla.

- **Transparência:** controle deslizante no topo da telinha (15% a 100%; a rodinha do mouse sobre ele também ajusta). Você vê a página por trás.
- **Olho:** com ele ligado, a telinha fica opaca enquanto o mouse está em cima e volta à transparência quando você sai.
- **Modo fantasma (seta):** os cliques atravessam a telinha e vão para a página de baixo; a barra do topo continua clicável para desligar.
- **Arrastar** pela barra do topo, **redimensionar** pelos cantos e bordas, **minimizar** (ou duplo clique na barra) deixa só a barra e o som continua.
- Tamanho, posição e transparência ficam salvos.
- Mini navegador com voltar/avançar, recarregar, barra de pesquisa do Google, abas (aparecem quando há mais de uma), favoritos (Google, YouTube, YouTube Music, Spotify, ChatGPT, Gemini, Claude, WhatsApp; a estrela adiciona a página atual) e botão para abrir numa aba normal.
- As funções do Focus Keeper valem dentro da telinha.
- Fica acima até de vídeo em tela cheia da página.

**Trocar de aba:** por padrão a telinha vai junto para a aba que você abrir. Como ela é desenhada dentro da página, ao mudar de aba o conteúdo recarrega; vídeos do YouTube voltam no mesmo ponto. Nas Opções dá para desligar "Seguir ao trocar de aba": aí ela fica na aba onde foi aberta e continua tocando lá enquanto você usa outras abas. Em páginas internas do Chrome (`chrome://`, nova aba, Web Store) ela não pode aparecer e volta quando você abre um site.

Como funciona: sites como Google e YouTube proíbem aparecer dentro de outra página (`X-Frame-Options`/`frame-ancestors`). A extensão remove esses cabeçalhos **somente** para o que é carregado pelo próprio mini navegador; nas abas normais a proteção continua. Links clicados dentro da telinha são abertos pelo mini navegador, por isso funcionam mesmo em sites protegidos.

Limites: dependendo das configurações de cookies do Chrome, sites dentro da telinha podem aparecer deslogados (eles ficam "dentro" de outro site). Alguns sites se recusam a funcionar embutidos e conteúdo com DRM pesado (Netflix, às vezes Spotify) pode não tocar.

## Resposta rápida com IA (Groq, Gemini, OpenRouter, Claude ou ChatGPT)

1. Pegue uma chave grátis e cole em **Opções → Resposta rápida com IA**, depois clique em **Testar** (confere a chave e lista os modelos liberados):
   - **Groq** (recomendado: grátis, sem cartão e muito rápido): https://console.groq.com/keys — modelo padrão `openai/gpt-oss-120b`.
   - **Gemini**: https://aistudio.google.com/apikey — modelo padrão `gemini-3.6-flash`.
   - **OpenRouter** (modelos grátis, 50 pedidos por dia): https://openrouter.ai/keys — modelo padrão `openrouter/free`, que escolhe sozinho um modelo grátis disponível.

   - **Claude** (PAGO, desativado por padrão): https://console.anthropic.com/settings/keys — modelo padrão `claude-haiku-5-5`, o mais barato e rápido.
   - **ChatGPT** (PAGO, desativado por padrão): https://platform.openai.com/api-keys — modelo padrão `gpt-5-mini`.

   Claude e ChatGPT cobram cada resposta na sua conta da API (precisa colocar créditos; as assinaturas Claude Pro e ChatGPT Plus não valem para a API). Eles só são usados se você marcar "usar" no bloco deles, nem como reserva.

   Escolha qual IA vai primeiro. Com "tentar as outras" ligado, se ela estiver em alta demanda ou sem limite, a extensão pergunta sozinha para a próxima que tiver chave.
2. **Segure Alt e arraste com o botão esquerdo sobre o texto.** Ao soltar o mouse, o texto selecionado vai sozinho para a IA (pode soltar o Alt depois).
3. A resposta aparece perto do mouse num balão **100% transparente**, só com o texto e o contorno, por **4 segundos** (ajustável de 1 a 30 s). Apertar **Alt** de novo fecha na hora, inclusive enquanto ainda está esperando a resposta.

- Selecionar sem Alt continua normal. Alt + clique simples e seleções dentro de campos de texto não enviam nada.
- Funciona também em links (seleciona o texto sem abrir o link) e em páginas que bloqueiam seleção.
- Em Opções → "Como enviar" dá para trocar para **Selecionar e soltar** (sem Alt), **Selecionar, parar e soltar** (só envia se o mouse ficar parado no fim da seleção pelo tempo escolhido; evita envios ao copiar texto) ou para o **botão direito** (segurar o direito sobre o texto selecionado).
- Funciona em qualquer site e dentro da telinha flutuante. A página não perde o foco e nenhuma aba ou janela é aberta, então as proteções do Focus Keeper continuam valendo.
- Nas Opções: tempo na tela, tempo parado antes de soltar, tamanho e cor do texto, sombra escura nas letras (para ler em qualquer fundo), IA usada primeiro, modelos e a instrução enviada à IA.
- A chamada é feita pelo service worker da extensão direto na API escolhida, com a sua chave; as chaves ficam só no `chrome.storage.local` deste computador.
- No modo botão direito, arrastar com ele para selecionar só funciona no Windows.

## Modo Stealth

Esconde o destaque azul quando você seleciona um texto. O texto continua selecionado de verdade (dá para copiar e mandar para a IA). Liga e desliga pelo popup (vale na hora, sem recarregar) e as subopções ficam em **Opções → Modo Stealth**:

- **Onde esconder:** *Em toda seleção* (qualquer texto, inclusive em campos de texto) ou *Só na seleção com Alt* (só o trecho que vai para a IA; nesse modo a extensão nem cria uma seleção real, só lê o texto).
- **Como fica:** *Invisível total* (nenhum destaque) ou *Discreto* (um cinza bem clarinho para você se orientar).
- Vale em todas as páginas, em iframes e dentro da telinha flutuante. Há um atalho opcional ("Ligar/desligar o Modo Stealth") para definir em `chrome://extensions/shortcuts`.
- Não funciona em páginas internas do Chrome, no leitor de PDF do Chrome e em editores que desenham a própria seleção (como o Google Docs).

## Controles

- **Popup:** liga/desliga geral, botão para o site atual, contador de detecções bloqueadas e os recursos acima.
- **Atalhos:** `Alt+J` mostra/esconde a telinha; `Alt+Shift+F` liga/desliga no site atual (mude em `chrome://extensions/shortcuts`).
- **Modos (Opções):** "em todos os sites, menos as exceções" ou "só nos sites que eu escolher".
- **Badge:** `ON` verde = ativo nesta aba; `OFF` = extensão desligada.
- Exportar/importar configurações em JSON.

## Arquivos

- `main.js` roda no contexto da página (MAIN world) no `document_start`, em todos os frames, e faz o spoof. As funções alteradas continuam respondendo `[native code]` no `toString()`.
- `isolated.js` lê as configurações e avisa o `main.js` se deve agir naquela página.
- `overlay.js` desenha a telinha (arrastar, redimensionar, transparência); `mini.html/js/css` é o mini navegador dentro dela; `panelbridge.js` roda só nas páginas abertas no mini navegador e informa endereço/título.
- `stealth.js` aplica o Modo Stealth em cada página.
- `quickai.js` cuida do gesto do mouse e do balão transparente; as chamadas às IAs ficam em `background.js`.
- `background.js` registra os scripts dinamicamente (sites da lista de exceções nem recebem o script), atualiza o badge e cuida do contador e dos atalhos.

## Limites

- Páginas internas do navegador (`chrome://`, Chrome Web Store) não aceitam extensões.
- Timers do próprio site (`setInterval` etc.) continuam sendo desacelerados pelo Chrome em abas escondidas; a extensão só mantém os quadros de animação/vídeo.
- Em sites com CSP que proíbe workers, o modo de animação cai para ~1 quadro por segundo.
