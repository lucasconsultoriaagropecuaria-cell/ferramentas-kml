# Robô das histórias

Abre a página como um celular, toca todas as histórias com o relógio acelerado (no tempo real de cada áudio) e confere frase por frase. Leva menos de um minuto.

```
npm install
node historias/robo/conferir.mjs                      # confere tudo
node historias/robo/conferir.mjs --so "sorveteria"    # só uma história
node historias/robo/conferir.mjs --album              # relatório com fotos de todas
node historias/robo/gravar-vozes.cjs                  # grava a voz das frases novas (pip install edge-tts, ffmpeg)
```

O resultado fica em `historias/robo/saida/relatorio.html`. No GitHub, roda sozinho a cada mudança em `historias/` (aba **Actions**).

**Erro (reprova):** frase sem voz ou áudio estragado · algo falado que não aparece · cor ou quantidade errada · inglês falado sem a figura · personagem ou desenho repetido · rosto preso num sentimento · imagem de cenário faltando · palavra repetida · bicho do "Cadê?" fora da tela · página cortada, com erro ou que não abre sem internet.

**Aviso (olhar):** tela parada ou muito tempo sem imagem nova · coisa escondida, pequena ou atrasada · bicho no cenário errado · cenário trocando rápido · tela lotada · pontuação · voz fora do ritmo.

O que o robô **não** julga: se a história é boa, se o português está bonito ou se a pronúncia está certa. Para isso, ouvir e ver o álbum.

- `gancho.js` é encaixado só na cópia que o robô abre; a página publicada não muda.
- `excecoes.json` lista o que é de propósito, com o motivo.
- Mudou ou criou frase? Rode `gravar-vozes.cjs` e depois `conferir.mjs`.

## Histórias da família (cifradas)

O site é público; por isso textos, nomes e vozes das histórias com gente de verdade ficam cifrados em `historias/familia/` e só abrem com o código da família. **A fonte em texto aberto, os nomes e o código nunca entram no projeto** (nem em mensagens de commit).

```
node historias/robo/familia.cjs abrir   /fora/do/projeto/fonte.json "codigo"   # recupera a fonte do que está publicado
node historias/robo/familia.cjs cifrar  /fora/do/projeto/fonte.json "codigo"   # grava as vozes novas e cifra de novo
node historias/robo/conferir.mjs --familia "codigo" --saida /fora/do/projeto   # o robô confere também essas histórias
```
