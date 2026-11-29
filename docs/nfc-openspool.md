# Etiquetas NFC (OpenSpool) no catálogo

Implementação da gravação/leitura de etiquetas NFC para carretéis, lidas pela
Snapmaker U1 com o firmware estendido do paxx12. Complementa o `estudo.txt`.

## O que foi implementado

- **Admin → Filamentos**: cada filamento ganhou os campos OpenSpool (marca,
  material, variação, temperaturas, diâmetro, opacidade, cores adicionais).
- **Botão NFC por filamento**: mostra o JSON, quanto ocupa em cada NTAG, avisos
  de validação e grava a etiqueta direto pelo Chrome do Android (Web NFC).
  Depois de gravar, o UID da tag é vinculado ao filamento.
- **Ler etiqueta**: identifica o carretel pelo UID. Se o UID não estiver
  vinculado e a tag tiver OpenSpool, permite cadastrar um filamento novo com os
  dados da tag ou vincular a um existente.
- **Backend**: tabela `filament_tags` (N tags por filamento: um por carretel ou
  por lado). Um UID pertence a um único filamento; vincular de novo transfere
  (mesma regra do SpoolLink).
  - `GET    /api/filaments/tags/:uid`
  - `POST   /api/filaments/:id/tags`  `{ uid, payload?, gravada? }`
  - `DELETE /api/filaments/:id/tags/:uid`

UID no formato do firmware/SpoolLink: hexadecimal maiúsculo sem separadores
(`04A1B2C3D4E5F6`). Isso deixa pronto um futuro sync com o Spoolman (`card_uids`).

## O que o firmware realmente lê

Verificado no parser do firmware
(`overlays/firmware-extended/13-patch-rfid/.../filament_protocol_ndef.py`,
branch `develop`), não só na documentação:

| Campo JSON | Vira na U1 | Observação |
|---|---|---|
| `protocol` | — | Precisa ser `"openspool"`, senão a tag é rejeitada |
| `brand` | VENDOR / MANUFACTURER | default `Generic` |
| `type` | MAIN_TYPE | convertido para maiúsculas |
| `subtype` | SUB_TYPE | default `Basic`. O Orca casa `<brand> <type> <subtype>` |
| `color_hex` | RGB_1 | aceita com ou sem `#`. Gravamos `RRGGBB` |
| `additional_color_hexes` | RGB_2..5 | no máximo 4 |
| `alpha` | ALPHA | **string hex `"8D"`**, ver abaixo |
| `min_temp` | HOTEND_MIN_TEMP, **FIRST_LAYER_TEMP, OTHER_LAYER_TEMP** | é a temperatura em que a U1 imprime |
| `max_temp` | HOTEND_MAX_TEMP | só o limite |
| `bed_min_temp` / `bed_max_temp` | BED_TEMP | usa o mín. se > 0, senão o máx. |
| `diameter` | DIAMETER (×100) | default 1.75 |
| `weight` | WEIGHT | gramas |
| `spool_id` | — | **ignorado** pelo parser NDEF embutido |

### Marcas, variações e cores aceitas

- **Firmware:** aceita qualquer texto em `brand`. Para `subtype` mapeia
  `Basic, Matte, SnapSpeed, Silk, Support, HF, 95A, 95A HF`.
- **Snapmaker Orca:** é quem limita. Ele procura o perfil `<marca> <tipo> <variação>`.
  Se o perfil não existir, o carretel some da lista, a menos que a U1 esteja em
  **OpenRFID (force generic vendor)**, que rotula tudo como Generic.
  Na versão 2.3.2, os perfis U1 cobrem as marcas **Generic, Snapmaker, PolyLite e
  PolyTerra**. O formulário só oferece essas marcas, filtra a variação pelo
  material e mostra se a combinação escolhida tem perfil.
- **Cor:** livre. A U1 guarda RGB de 24 bits (`RGB_1`), mais até 4 cores extras e
  a opacidade. Não existe paleta fixa.
- **Diâmetro:** a U1 só usa 1,75 mm. O valor é fixo.
- **Temperaturas padrão:** vêm dos perfis do Snapmaker Orca 2.3.2. Ao escolher
  marca, material ou variação, o formulário preenche automaticamente:
  - temperatura de impressão = `nozzle_temperature`;
  - bico máximo = `nozzle_temperature_range_high`;
  - mesa = `hot_plate_temp` (placa PEI).

  A tabela fica em `PROFILE_TEMPS`, no arquivo `frontend/src/lib/openspool.js`.
  Ela vale também para cadastros antigos sem temperatura e para filamentos
  cadastrados a partir de uma etiqueta lida.

### Correções em relação ao estudo

1. **`alpha` vai como string hexadecimal de 2 dígitos (`"8D"`).** Existem dois
   leitores diferentes na U1:
   - **Modo OpenRFID** (`rfid: openrfid` / `openrfid-generic`, o que usamos): o
     processador `OpenRFID/src/tag/openspool/processor.py` faz
     `int(data.get('alpha', 'FF'), 16)`. Com número (`141`) dá `TypeError` e a
     **tag inteira é rejeitada** (material e cor ficam `N/A`, só o UID aparece).
     Visto em produção em 2026-11-29.
   - **Modo Snapmaker embutido** (`filament_protocol_ndef.py`): faz `int(alpha)`.
     Com a string hex ele cai no default 255; só perde a opacidade.

   O sistema grava string hex e omite o campo quando é 255. A leitura pelo
   celular (`parseAlpha`) aceita os dois formatos, então tags antigas gravadas
   com inteiro continuam legíveis no painel, mas **precisam ser regravadas** para
   a U1 em modo OpenRFID.
2. **`min_temp` não é "mínima", é a temperatura de impressão.** O firmware usa
   esse valor nas camadas. Por isso o formulário chama o campo de
   "Temp. impressão".
3. Temperaturas podem ir como número ou string (o firmware converte com
   `int()`). O sistema grava número.
4. Tamanho: um filamento típico ocupa entre 160 e 260 bytes com a estrutura
   NDEF. Isso cabe em NTAG215 e NTAG216. Na NTAG213 (144 B) normalmente não cabe.

## Como testar no celular

A Web NFC só funciona no **Chrome do Android** e em **contexto seguro** (HTTPS
ou `localhost`). Abrir `http://192.168.x.x:3000` no celular **não** expõe a API.
Além disso, `VITE_API_URL=http://localhost:3066/api` no celular aponta para o
próprio celular.

Para desenvolvimento, use USB com depuração ativada:

```bash
adb reverse tcp:3000 tcp:3000
adb reverse tcp:3066 tcp:3066
# no Chrome do celular: http://localhost:3000/admin/filamentos
```

Em produção (HTTPS) funciona direto.

Sem Web NFC (desktop ou iPhone), o modal oferece copiar ou baixar o JSON para
gravar com o NFC Tools (registro MIME `application/json`) ou com o U1 RFID.

## Limitações conhecidas

- As tags originais da Snapmaker (MIFARE Classic, assinadas com RSA) não são
  lidas pela Web NFC e não podem ser falsificadas. A leitura cai em "sem dados
  NDEF legíveis".
- Nunca chamamos `makeReadOnly()`, para que a etiqueta continue regravável.
- A gravação é feita em dois passos. Primeiro roda `write()` sozinho. Depois o
  usuário encosta a etiqueta de novo, o sistema lê com `scan()`, confere se o
  JSON gravado bate e vincula o UID.
  - A primeira versão abria um `scan()` e chamava `write()` dentro do evento
    `reading`. Num Galaxy A54 isso deu `NetworkError`, por isso foi trocada.
- `NetworkError` na gravação é uma falha de E/S com a tag. Causas comuns:
  etiqueta NTAG213 pequena demais (use o **modo compacto**, em que um Generic
  PLA Basic ocupa ~125 B de mensagem NDEF; o limite da NTAG213 no Android é 137 B), etiqueta que não é NTAG (MIFARE Classic) ou etiqueta
  travada. O modal mostra o detalhe técnico do erro.
- A validação física (tag → U1 → Orca) ainda precisa ser feita na máquina, com
  o firmware estendido instalado e o RFID em modo OpenRFID ou Snapmaker.
