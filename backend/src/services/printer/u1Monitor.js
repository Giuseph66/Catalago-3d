// Acompanha a U1 por polling REST (funciona em qualquer versão do Node, sem WebSocket).
// Rápido (1 s) enquanto alguém está com a aba da impressora aberta; lento (10 s) no resto
// do tempo, só para detectar início/fim de impressão.
import { EventEmitter } from 'events';
import { u1Get, U1_ENABLED } from './u1Client.js';

const OBJECTS = [
  'webhooks',
  'print_stats',
  'virtual_sdcard',
  'display_status',
  'pause_resume',
  'idle_timeout',
  'toolhead',
  'gcode_move',
  'heater_bed',
  'extruder',
  'extruder1',
  'extruder2',
  'extruder3',
  'temperature_sensor cavity',
  'fan',
  'fan_generic cavity_fan',
  'led cavity_led',
  'purifier',
  'print_task_config',
  'filament_feed left',
  'filament_feed right',
  'filament_detect',
  'filament_motion_sensor e0_filament',
  'filament_motion_sensor e1_filament',
  'filament_motion_sensor e2_filament',
  'filament_motion_sensor e3_filament',
  'exclude_object',
  'defect_detection',
  'timelapse',
  'machine_state_manager',
  'system_stats',
];

const QUERY = '/printer/objects/query?' + OBJECTS.map(encodeURIComponent).join('&');
const FAST_MS = 1000;
const SLOW_MS = 10000;
const VIEWER_TTL_MS = 20000;

class U1Monitor extends EventEmitter {
  constructor() {
    super();
    this.status = null; // última leitura dos objetos
    this.online = false;
    this.error = null;
    this.updatedAt = null;
    this.lastViewerAt = 0;
    this.prevState = null;
    this.prevFile = null;
    this.extra = { procStats: null, extraAt: 0 };
    this.timer = null;
    this.running = false;
  }

  start() {
    if (this.running || !U1_ENABLED) return;
    this.running = true;
    this.loop();
  }

  touchViewer() {
    const wasIdle = Date.now() - this.lastViewerAt > VIEWER_TTL_MS;
    this.lastViewerAt = Date.now();
    // Acabou de abrir a aba: lê na hora em vez de esperar o ciclo lento
    if (wasIdle && this.running) {
      clearTimeout(this.timer);
      this.loop();
    }
  }

  get hasViewer() {
    return Date.now() - this.lastViewerAt < VIEWER_TTL_MS;
  }

  async loop() {
    clearTimeout(this.timer);
    await this.poll();
    if (this.running) this.timer = setTimeout(() => this.loop(), this.hasViewer ? FAST_MS : SLOW_MS);
  }

  async poll() {
    try {
      const result = await u1Get(QUERY, { timeout: 4000 });
      this.status = result.status;
      this.online = true;
      this.error = null;
      this.updatedAt = new Date().toISOString();
      this.detectTransitions();
      if (this.hasViewer && Date.now() - this.extra.extraAt > 15000) this.pollExtra();
    } catch (error) {
      if (this.online) this.emit('offline', error);
      this.online = false;
      this.error = error.message;
    }
  }

  async pollExtra() {
    this.extra.extraAt = Date.now();
    try {
      const stats = await u1Get('/machine/proc_stats', { timeout: 4000 });
      const last = stats.moonraker_stats?.at?.(-1);
      this.extra.procStats = {
        cpuTemp: stats.cpu_temp,
        cpuUsage: stats.system_cpu_usage?.cpu,
        memory: stats.system_memory,
        moonrakerMemory: last?.memory,
        websocketConnections: stats.websocket_connections,
        network: stats.network?.wlan0 ? { bandwidth: stats.network.wlan0.bandwidth } : null,
      };
    } catch {
      // opcional
    }
  }

  detectTransitions() {
    const ps = this.status?.print_stats;
    if (!ps) return;
    const state = ps.state;
    const file = ps.filename || null;
    if (this.prevState && state !== this.prevState) {
      const payload = { from: this.prevState, to: state, filename: file || this.prevFile, at: new Date().toISOString() };
      console.log(`🖨️  U1: ${payload.from} → ${payload.to} (${payload.filename || '-'})`);
      this.emit('transition', payload);
      if (state === 'complete') this.emit('job:complete', payload);
      if (state === 'cancelled') this.emit('job:cancelled', payload);
      if (state === 'error') this.emit('job:error', payload);
      if (state === 'printing' && this.prevState !== 'paused') this.emit('job:started', payload);
    }
    this.prevState = state;
    this.prevFile = file;
  }

  snapshot() {
    return {
      online: this.online,
      error: this.error,
      updatedAt: this.updatedAt,
      status: this.status,
      proc: this.extra.procStats,
    };
  }

  get printState() {
    return this.status?.print_stats?.state || null;
  }

  // Ler agora (usado antes de comandos com trava de estado)
  async fresh() {
    await this.poll();
    return this.snapshot();
  }
}

export const u1Monitor = new U1Monitor();
