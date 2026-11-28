# Snapmaker U1 — o que dá pra extrair pela rede

Levantamento feito em **28/11/2026** direto na máquina (`192.168.0.11`, hostname `lava`),
a partir do servidor, que está na mesma rede. Tudo abaixo foi **testado de verdade**,
não só lido de documentação. Durante os testes a máquina estava imprimindo
(`Tampoes_PLA_1h28m.gcode`); só foram feitas leituras (GET), exceto o teste da câmera
descrito na seção 5.

## 1. Resumo

| Recurso | Dá pra usar? | Como |
|---|---|---|
| Estado em tempo real (temperaturas, progresso, camada, ferramenta ativa) | **Sim** | Moonraker REST/WebSocket |
| Detectar início/fim/cancelamento/erro de impressão | **Sim** | WebSocket (`notify_status_update`, `notify_history_changed`) |
| Histórico completo de jobs (993 jobs, tempo, filamento gasto) | **Sim** | `/server/history/*` |
| Fila de produção sincronizada com a máquina | **Sim** | `/server/files/*`, `/printer/print/start` |
| Filamento carregado em cada um dos 4 slots (material, cor, presença) | **Sim** | `print_task_config`, `filament_feed`, `filament_detect` |
| Câmera ao vivo (foto 1080p) | **Sim, com um truque** | `camera.start_monitor` + `monitor.jpg` (seção 5) |
| Câmera em vídeo contínuo (RTSP/MJPEG/WebRTC) | **Não** no firmware original | Só com firmware estendido do paxx12 |
| Timelapses prontos (mp4 + jpg) | **Sim** | raiz `camera` do Moonraker (488 arquivos) |
| Download de gcode, thumbnails e metadados | **Sim** | `/server/files/*` |
| Logs e arquivos de configuração | **Sim (leitura)** | raízes `logs` e `config` |
| Autenticação | **Nenhuma** | IPs da LAN são "trusted" |

**Firmware:** original da Snapmaker `1.2.0` (software `1.2.0.106_20260323113459`),
Moonraker `1.2.0`, API `1.4.0`. **Não é** o firmware estendido do paxx12
(sem RTSP, sem SSH; `/webcam/` dá 502).

> ⚠️ **Segurança.** Qualquer máquina da LAN consegue ler tudo *e* mandar G-code,
> iniciar/cancelar impressão e reiniciar a máquina, sem senha. O backend deve ser o
> único ponto de acesso; nunca exponha a U1 (ou um proxy sem autenticação para ela)
> na internet. Os endpoints do nosso backend precisam continuar atrás do JWT.

## 2. Portas

| Porta | Serviço | Observação |
|---|---|---|
| 80 | nginx → Moonraker + UI (Fluidd) | WebSocket em `ws://192.168.0.11/websocket` |
| **7125** | Moonraker direto | REST + WebSocket (`/websocket`). **É a que usamos.** |
| 8883 | MQTT com TLS | Exige certificado de cliente (mTLS). É o canal do Snapmaker Orca. Fora de alcance sem o certificado |
| 1884 | MQTT sem TLS | Aceita conexão anônima, mas não entregou nenhuma mensagem nos tópicos testados (provável ACL/bridge). Não usar |
| 22, 8554, 8080 | — | Fechadas (não há SSH nem RTSP) |

Moonraker `trusted_clients` inclui `192.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`.
CORS permite `*.lan` e `*.local`, então do **navegador** (origem diferente) não dá pra
chamar direto: o acesso deve passar pelo backend Node.

## 3. API Moonraker (REST) — o que respondeu

Base: `http://192.168.0.11:7125`

| Endpoint | Retorna |
|---|---|
| `GET /server/info` | versões, componentes carregados (`webcam`, `mqtt`, `history`, `job_queue`, `snapmakercloud`, `repeater`…) |
| `GET /printer/info` | estado do Klippy, versão do software |
| `GET /machine/system_info` | modelo `Snapmaker U1`, 4 bicos de 0.4 mm, CPU aarch64, 1 GB RAM, rede |
| `GET /machine/proc_stats` | CPU/memória/temperatura da CPU (~66 °C imprimindo) |
| `GET /printer/objects/list` | 192 objetos Klipper (83 não-macro + 109 macros) |
| `GET /printer/objects/query?obj1&obj2` | estado atual dos objetos |
| `GET /server/history/list?limit=N` / `/server/history/totals` | histórico e totais |
| `GET /server/files/list` / `/server/files/metadata?filename=` | gcodes e metadados |
| `GET /server/files/gcodes/<arquivo>` | baixa o gcode |
| `GET /server/files/gcodes/.thumbs/<nome>-300x300.png` | thumbnail |
| `GET /server/files/camera/<arquivo>` | timelapses e `monitor.jpg` |
| `GET /server/files/list?root=config` / `root=logs` | configs e logs (somente leitura) |
| `GET /server/job_queue/status` | fila nativa (vazia, `paused`) |
| `GET /server/gcode_store?count=N` | últimas linhas do console |
| `GET /server/webcams/list` | **vazio** — a câmera não é registrada como webcam |
| `GET /api/version` | compat OctoPrint (`OctoPrint (Moonraker 1.2.0)`) |

Ações (**não testadas** por segurança; são as padrão do Moonraker):
`POST /printer/print/start|pause|resume|cancel`, `POST /printer/gcode/script`,
`POST /printer/emergency_stop`, `POST /server/files/upload`, `POST /server/job_queue/job`.

## 4. Dados de estado úteis (`/printer/objects/query`)

Objetos específicos da U1 e o que trazem:

| Objeto | Conteúdo |
|---|---|
| `print_stats` | `state` (`standby/printing/paused/complete/cancelled/error`), `filename`, `print_duration`, `total_duration`, `filament_used` (mm), `info.current_layer` / `info.total_layer` |
| `virtual_sdcard` | `progress` (0–1), `file_position`, `file_size`, `is_active` |
| `display_status` | `progress` mostrado na tela |
| `extruder`, `extruder1..3` | temperatura/alvo/potência, `state` (`ACTIVATE`/`PARKED`), `switch_count`, `error_count`, `retry_count` por cabeça |
| `toolhead` | `extruder` ativo, posição XYZ, eixos homed, velocidade/aceleração |
| `heater_bed` | temperatura/alvo/potência da mesa |
| `temperature_sensor cavity`, `fan_generic cavity_fan`, `led cavity_led` | temperatura da câmara fechada, ventoinha, LED interno |
| `purifier` | purificador (energia detectada, ventoinha) |
| `print_task_config` | **filamento por slot**: `filament_vendor`, `filament_type`, `filament_sub_type`, `filament_color_rgba`, `filament_official`, `filament_exist`, `extruders_used` (quais cabeças o job usa), flags de calibração/auto-reposição |
| `filament_feed left/right` | por canal: `filament_detected`, `channel_state` (`load_finish`, `wait_insert`…), `channel_error` |
| `filament_motion_sensor eN_filament` | sensor de fim de filamento por cabeça |
| `filament_entangle_detect eN_filament` | detecção de emaranhado |
| `filament_detect` | **leitura RFID/NFC** dos 4 slots (ver 4.1) |
| `defect_detection` | IA da câmera ligada: `clean_bed`, `noodle` (espaguete), `residue`, `nozzle` e sensibilidades |
| `timelapse` | `is_active` |
| `power_loss_check` | recuperação de queda de energia |
| `machine_state_manager` | `main_state` e `action_code` (códigos numéricos internos) |
| `exclude_object` | objetos excluídos durante o job |
| `system_stats` | carga/memória do host |

### 4.1 `filament_detect` (NFC) — ponte com o projeto de etiquetas

Retorna um array `info[4]` (um por slot) com os campos do protocolo da tag:
`VENDOR`, `MANUFACTURER`, `MAIN_TYPE`, `SUB_TYPE`, `ARGB_COLOR`, `RGB_1..5`,
`DIAMETER`, `WEIGHT`, `LENGTH`, `DRYING_TEMP/TIME`, `HOTEND_MIN/MAX_TEMP`, `BED_TEMP`,
`FIRST_LAYER_TEMP`, `SKU`, `MF_DATE`, `CARD_UID`, `OFFICIAL`.

Na hora do teste **todos os slots estavam `NONE`** (nenhuma tag lida). Os carretéis
carregados foram configurados manualmente (`Generic PLA` / `Generic PETG`, não oficiais).
Ou seja: ao gravar as etiquetas OpenSpool (ver [nfc-openspool.md](nfc-openspool.md)) e
colar nos carretéis, dá para **conferir pela API qual carretel está em cada slot** pelo
`CARD_UID`, que casa com `filament_tags.uid` do banco. Isso fecha o ciclo
"etiqueta ↔ filamento do catálogo ↔ slot da máquina". Observação: o formato
OpenSpool só é interpretado pelo firmware estendido; no firmware original a leitura só
reconhece etiquetas oficiais da Snapmaker — validar com uma etiqueta real antes de
depender disso.

Também dá para deduzir consumo: `print_stats.filament_used` (mm) é por job; o metadata
do gcode traz `filament_weight` por cabeça e `filament_weight_total` (g).

## 5. Câmera

**Hardware:** câmera MIPI interna (`/dev/video11`, 1920×1080, NV12), gerida pelo
serviço `unisrv` (não pelo Moonraker). O firmware original **não** publica stream
HTTP/RTSP; o `/webcam/?action=stream|snapshot` do nginx devolve **502** porque não há
nada atrás. Moonraker não tem webcam cadastrada. Os JPEG de referência e as IAs de
defeito usam essa mesma câmera.

**O que funciona (testado):** ligar o "monitor" da câmera pelo WebSocket. Isso faz o
`unisrv` capturar um JPEG ~**2,2 vezes por segundo** (≈445 ms por captura) e gravá-lo
na raiz `camera`, acessível por HTTP.

```text
1. WebSocket: ws://192.168.0.11:7125/websocket
   → {"jsonrpc":"2.0","method":"camera.start_monitor","params":{"domain":"lan","interval":0},"id":1}
   ← notify_camera_status_change {"monitor_domain":"lan","monitoring":true}
2. GET http://192.168.0.11:7125/server/files/camera/monitor.jpg
   → image/jpeg, 1920×1080, ~80 KB, ~35 ms para baixar
```

- O arquivo é reescrito continuamente; em ~1 de 6 leituras o arquivo sumiu por
  instantes (troca não atômica). O consumidor deve tolerar 404/arquivo parcial e tentar
  de novo.
- Para "vídeo", o cliente faz polling de `monitor.jpg` a ~2 fps (ou o backend serve um
  `multipart/x-mixed-replace` MJPEG a partir dele — é só repetir a leitura).
- Parte da comunidade (HA, forum Snapmaker) reenvia `start_monitor` a cada 5 s só
  durante a impressão como "keepalive". **No nosso teste, o monitor ficou ativo por
  mais de 5 minutos sem reenviar.** Não sabemos se existe timeout; mantenha um
  keepalive barato (reenvio a cada ~30 s, só enquanto alguém assiste).
- **Ponto em aberto:** `camera.stop_monitor` (params `{"domain":"lan"}` e `{}`) foi
  aceito (`Receive normal request … camera.stop_monitor`, uma vez log `Stop monitor.`)
  mas **a captura continuou** nos minutos seguintes. Ainda não sabemos como desligar
  sem reiniciar. Impacto: ~2 fps de captura (CPU baixa; CPU total ficou ~10–13 %).
  Investigar antes de produção; reiniciar a U1 deve zerar.
- `camera.get_status` **não** existe no Moonraker (`Method not found`); só no `unisrv`
  via MQTT (inacessível, ver seção 2).
- Prints enquanto a máquina trabalha: a câmera fica no fundo e enxerga a mesa
  (foto de teste mostrou o job em andamento com boa nitidez).
- A câmera ainda é usada pela IA `defect_detection` (`camera.detect_capture` a cada
  ~90 s durante o print, gravando `/tmp/printer_detection.jpg` na máquina; não exposto).

**Timelapses prontos:** raiz `camera` tem **488 arquivos** (par `.mp4` + `.jpg` por
job), nome `<modelo>_<material>_<duração>_<AAAAMMDDhhmmss>.mp4`. Podem ser baixados em
`GET /server/files/camera/<nome>` (tem arquivo de ~92 MB; use stream/Range). Útil para
anexar ao produto/pedido concluído.

**Alternativa para vídeo de verdade:** instalar o firmware estendido
([paxx12](https://github.com/paxx12-snapmaker-u1/SnapmakerU1-Extended-Firmware)),
que adiciona WebRTC/MJPEG/RTSP (`rtsp://<ip>:8554/stream`). Troca o firmware da
máquina — decisão do usuário, não necessária para as fotos.

## 6. Como detectar "finalização" (o que o usuário pediu)

Duas formas, usar as duas juntas.

### 6.1 Push — WebSocket (preferido)

`ws://192.168.0.11:7125/websocket`. Depois de conectar, assinar objetos:

```json
{"jsonrpc":"2.0","method":"printer.objects.subscribe","params":{"objects":{
  "print_stats":null,"virtual_sdcard":null,"print_task_config":null,
  "filament_feed left":null,"filament_feed right":null,
  "extruder":null,"extruder1":null,"extruder2":null,"extruder3":null,"heater_bed":null
}},"id":1}
```

Notificações recebidas (testado): `notify_status_update` (~4/s durante o print, só com
campos que mudaram), `notify_proc_stat_update` (1/s), `notify_camera_status_change`.
Padrão do Moonraker, não observadas porque nada terminou durante o teste:
`notify_history_changed` (`action: added|finished`), `notify_klippy_ready|shutdown|disconnected`,
`notify_filelist_changed`, `notify_job_queue_changed`.

Regras de transição em `print_stats.state` (também visíveis no histórico):

| Evento | Como detectar |
|---|---|
| Iniciou | `standby/complete/cancelled → printing`; `filename` preenchido |
| Pausou | `printing → paused` |
| **Terminou** | `printing → complete` (histórico: `status: "completed"`) |
| Cancelou | `→ cancelled` |
| Erro / queda | `→ error`, `klippy_shutdown`, `interrupted` |
| Troca de cor/ferramenta | `toolhead.extruder` muda; `extruder_N.state` `ACTIVATE` |
| Acabou o filamento | `filament_motion_sensor *.filament_detected=false`, `filament_feed *.channel_state`, `channel_error` ≠ `ok` |

Distribuição real dos 300 últimos jobs: `completed 223`, `cancelled 64`,
`interrupted 7`, `klippy_shutdown 5`, `in_progress 1` (≈ **75 %** concluem).

### 6.2 Poll — reconciliação (rede de segurança)

A cada 5–10 s: `GET /printer/objects/query?print_stats&virtual_sdcard`. Se o backend
ficou fora do ar durante o fim do job, ao voltar consulte
`GET /server/history/list?limit=20` e compare `job_id` com o último processado
(`job_id` é hexadecimal crescente: `0003F2`). O histórico guarda `status`,
`start_time`, `end_time`, `print_duration`, `filament_used` e `metadata` completo.

## 7. Histórico e metadados (para custo/consumo)

`/server/history/list` → cada job traz: `job_id`, `filename`, `status`, `start_time`,
`end_time`, `print_duration`, `total_duration`, `filament_used`, e `metadata`:

`slicer` (SnapmakerOrca 2.2.4), `layer_count`, `object_height`, `estimated_time`,
`layer_height`, `first_layer_extr_temp`, `first_layer_bed_temp`,
`filament_type` (`PLA;PLA;PLA;PLA`), `filament_name`, `filament_colour`,
`filament_weight` (g por cabeça), `filament_weight_total`, `filament_total` (mm),
`thumbnails` (48/96/300 px).

`/server/history/totals` (no momento do teste): **993 jobs**, 7,6 M s totais,
6,16 M s imprimindo, 9,0 M mm de filamento, job mais longo ≈ 29 h.

Isso permite: **tempo real vs. estimado** por produto, **peso real de filamento** por
pedido (custo), taxa de falha por material e utilização da máquina — tudo sem digitar.

## 8. Como encaixar no projeto (proposta)

O projeto já tem `print_jobs` (status `FILA/IMPRIMINDO/PAUSADO/CONCLUIDO/CANCELADO`),
`filaments` e `filament_tags`. Integração sugerida, em ordem de valor/risco:

1. **Serviço `u1Monitor` no backend** (processo único, reconexão com backoff):
   mantém o WebSocket do Moonraker, guarda o último estado em memória e expõe
   `GET /api/printer/status` (autenticado). Variáveis: `U1_HOST=192.168.0.11`,
   `U1_PORT=7125`, `U1_ENABLED=true`.
2. **Finalização automática:** ao ver `printing → complete`, localizar o job
   `IMPRIMINDO` cujo gcode casa com `filename` (ou o único em andamento) e mover para
   `CONCLUIDO`, gravando `end_time`, duração real e `filament_weight` real;
   `cancelled/error` → `CANCELADO/PAUSADO` com motivo. Notificar (WhatsApp/painel).
3. **Painel "Máquina" no admin:** progresso, camada, ETA, temperaturas, slots 1–4 com
   cor/material (`print_task_config`) e miniatura do job (`/server/files/gcodes/.thumbs/…`).
4. **Câmera no admin:** rota `GET /api/printer/camera.jpg` (proxy de `monitor.jpg`,
   com `start_monitor` sob demanda) ou `…/camera.mjpg`. O navegador nunca fala com a U1.
5. **Importar histórico** (`/server/history/list`) para alimentar custo/tempo real.
6. **Timelapse no pedido:** copiar/servir o `.mp4` + `.jpg` do job concluído.
7. **Slots ↔ filamentos do catálogo:** casar `filament_detect.CARD_UID` com
   `filament_tags.uid`, ou `print_task_config` (tipo+cor) com `filaments`.
   Alertar quando o gcode precisa de um material que não está em nenhum slot.
8. **Só depois, e com confirmação humana:** enviar gcode e iniciar impressão da fila
   (`/server/files/upload` + `/printer/print/start`). É a única parte com risco físico
   (mesa livre? bico limpo?), então não automatizar sem trava.

Cuidados: não deixar o front chamar a U1 (CORS + sem auth); limitar polling de câmera;
tratar U1 offline como estado normal; timeouts curtos (5 s) nas chamadas.

## 8.1 O que já foi implementado (abas Impressora e Market)

**Backend** (`backend/src/services/printer`, `services/market`, rotas `/api/printer` e `/api/market`):

- `u1Monitor`: polling REST de ~30 objetos (1 s com a aba aberta, 10 s sem ninguém olhando).
  Detecta transições de `print_stats.state`; ao virar `complete`, sincroniza o Market 45 s e 3 min depois
  (o mp4 aparece uns 30 s após o fim).
- Câmera: `GET /api/printer/camera.jpg` devolve o último `monitor.jpg` válido (confere FFD8…FFD9),
  religa `camera.start_monitor` quando o quadro passa de 5 s. O front troca a imagem a ~1,5 fps.
- Simulação: `GET /api/printer/toolpath?file=` lê o gcode em streaming, converte arcos G2/G3, separa por
  `;LAYER_CHANGE`, guarda o byte de cada segmento e responde JSON gzip (cache em `/tmp/neurelix-toolpath`).
  8 MB de gcode → 129 mil segmentos, 1,1 MB, 1,5 s na primeira vez.
- Comandos: `POST /api/printer/action` com lista fechada (`pause`, `resume`, `cancel`, `estop`, `start`,
  `home`, `temperature`, `led`, `speed`, `flow`, `fan`, `cooldown`, `console`, `firmware_restart`).
  Travas no servidor: cancelar/pausar só imprimindo; iniciar/home/esfriar bloqueados imprimindo; limites de
  temperatura (bico 300 °C, mesa 110 °C); `estop` exige o texto `PARAR`. `U1_DRY_RUN=true` só registra.
  **Iniciar impressão** repete a sequência que a tela da U1 envia (capturada no `gui.log`):
  `SET_PRINT_EXTRUDER_MAP CONFIG_EXTRUDER=<ferramenta> MAP_EXTRUDER=<cabeça>` →
  `SET_PRINT_USED_EXTRUDERS EXTRUDERS=<cabeça>` →
  `SET_PRINT_PREFERENCES BED_LEVEL=0|1 FLOW_CALIBRATE=0 SHAPER_CALIBRATE=0 TIME_LAPSE_CAMERA=0|1` →
  `printer.print.start`. É assim que se liga o timelapse. Só jobs de uma cor: o formato com várias
  cabeças não apareceu em nenhum log, então multicor continua pelo Orca/tela.
  **Cancelar uma peça** (`exclude`): `EXCLUDE_OBJECT NAME=<nome>`. Exige gcode fatiado com "Excluir objetos"
  ligado no Orca (`; exclude_object = 1`), que gera `EXCLUDE_OBJECT_DEFINE NAME=… CENTER=… POLYGON=…` e
  `EXCLUDE_OBJECT_START/END` por camada. Verificado em 28/11 com `Dragon1_Front_50x150`: a U1 lista a peça em
  `exclude_object.objects` (nome em maiúsculas, contorno, `current_object`). O servidor recusa nome
  inexistente, peça já cancelada e a última peça restante. O cancelamento de verdade ainda não foi
  executado numa impressão com várias peças.
  Pausa/retomada usam `/printer/print/pause|resume`, o mesmo caminho que a tela e o app da U1 usam
  (visto no `moonraker.log`); o `PAUSE` do firmware chama `INNER_PAUSE` (estaciona e recolhe).
- Market: tabela `market_posts`. Timelapse ↔ job casado por `<gcode sem extensão>_<início UTC AAAAMMDDhhmmss>.mp4`
  (de 244 vídeos: 130 de jobs concluídos, 103 cancelados, 5 de outros estados, 6 sem job no histórico).
  Só concluídos entram. Aprovar copia o mp4 para `uploads/market/` (a impressora pode apagar).
  O `.jpg` que acompanha o timelapse tem 120×90: as fotos vêm de quadros 1080p do vídeo (capturados no
  navegador), da câmera da U1 ou de upload.
- Mídia em `<img>/<video>` usa token curto de escopo `media` na query (`?mt=`), válido 12 h e só nessas rotas.
- Requisitos: Node 18+ (fetch). Ligar a câmera (`camera.start_monitor`) usa o `WebSocket` nativo do Node 22+;
  em Node mais velho a câmera só funciona se o monitor já estiver ligado.

**Timelapse desligado:** desde julho as impressões saem com `time_lapse_camera: false`, então não geram
vídeo. Para peças novas aparecerem com vídeo no Market, ligue o timelapse ao enviar a impressão.
Enquanto isso, o botão "Sem timelapse" cria o post a partir de qualquer impressão concluída.

## 9. Pontos em aberto / não verificados

- Como **desligar** o monitor da câmera (seção 5) e se há timeout de inatividade.
- Eventos `notify_history_changed` reais no fim de um job (por construção do Moonraker;
  confirmar no primeiro job concluído com o serviço rodando).
- `filament_detect` com uma etiqueta real (oficial e OpenSpool) no firmware original.
- Quais ações (`print/start`, `gcode/script`) a U1 aceita sem estados extras
  (nenhuma foi chamada).
- MQTT 8883/1884: só Snapmaker Orca/app parecem conseguir usar; sem necessidade, já que
  Moonraker cobre o que precisamos.
- Dados coletados com a máquina imprimindo; objetos como `defect_detection` e
  `power_loss_check` merecem nova leitura em repouso.

## 10. Receitas de teste (somente leitura)

```bash
U1=http://192.168.0.11:7125
curl -s $U1/printer/info
curl -s "$U1/printer/objects/query?print_stats&virtual_sdcard&print_task_config&filament_detect"
curl -s "$U1/server/history/list?limit=5"
curl -s -o frame.jpg $U1/server/files/camera/monitor.jpg   # precisa do start_monitor (seção 5)
```

Fontes externas consultadas para a câmera/firmware estendido:
[Camera support (extended firmware)](https://snapmakeru1-extended-firmware.pages.dev/camera_support),
[repositório paxx12](https://github.com/paxx12-snapmaker-u1/SnapmakerU1-Extended-Firmware),
[HA: camera wakeup](https://community.home-assistant.io/t/snapmaker-u1-integration-with-full-camera-wakeup-support/1012758).

## 11. Market com o Claude (estúdio)

- **Padrão sem IA:** ao abrir um post, os textos saem do modelo de texto (`frontend/src/lib/marketCopy.js`),
  instantâneo. O botão **Gerar texto** refaz isso. O Claude só roda quando você clica em **Gerar com Claude**
  (preenche os campos ao terminar) ou nos botões do painel *Claude*: **Post com Claude**, **Editar vídeo**, **Narrar**.
- **Como roda:** `backend/src/services/market/claudeStudio.js` + `marketAi.js`.
  1. Junta as fotos do post e 6 quadros de cada vídeo (ffmpeg), reduzidos a 1280 px.
  2. Chama `claude -p --input-format stream-json --tools "" --json-schema …` num diretório vazio:
     as imagens vão **embutidas na mensagem** e o Claude fica **sem ferramentas** (não lê arquivos nem roda
     comandos no servidor). Testado: com `--tools Read` ele conseguia ler arquivos fora da pasta (inclusive
     configurações), por isso esse caminho foi descartado.
  3. Recebe JSON validado por schema. Para edição/narração, o servidor renderiza com ffmpeg: trecho, aceleração,
     recorte 9:16 na posição da peça, final congelado, textos e legendas (uma `drawtext` por linha).
- **Um trabalho por vez** (o CLI é pesado); estado em memória e último resultado salvo em `market_posts.aiResult`.
- **Medições (28/11):** post 61 s / US$ 0,014; narração 56 s + render 14 s / US$ 0,014; edição ~50 s / US$ 0,010.
- **Servidor:** instalar `ffmpeg` e deixar o `claude` logado no usuário do serviço; variáveis no `.env.example`.
- Post manual (`POST /api/market/manual`), anexar timelapse de outro post (`POST /:id/media/timelapse`),
  preço próprio do post (`preco`, vale sem produto). Uploads aceitam também `.mov`.
