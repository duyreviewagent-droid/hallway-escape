// net.js — online rooms for 2–4 players (serverless peer-to-peer, see p2p.js). The host runs the figure; everybody
// runs their own character and tells the others.
import { P2PRoom, support, newCode, cleanName, MAX } from './p2p.js';

export { support, MAX };
export class Net {
  constructor() { this.room = null; this.on = {}; this.players = []; }
  get id() { return this.room ? this.room.id : 0; }
  get isHost() { return !!this.room && this.room.isHost; }
  get code() { return this.room ? this.room.code : ''; }
  async host(name, look, code) { return this._open(code || newCode(), true, name, look); }
  async join(code, name, look) {
    code = String(code || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5);
    if (code.length !== 5) throw new Error('Room codes are 5 letters.');
    try { return await this._open(code, false, name, look); }
    catch (e) { if (e.code !== 'noroom') throw e; return this._open(code, false, name, look); }
  }
  async _open(code, asHost, name, look) {
    if (this.room) this.room.leave();
    const room = this.room = new P2PRoom({ name: cleanName(name), info: { look } });
    room.on = {
      peer: () => this._list(),
      peerLeave: (p, why) => { this._list(); this.on.left && this.on.left(p.id, why); },
      host: (id, old) => { this._list(); this.on.host && this.on.host(id, old); },
      data: (d, from) => { if (d && d.t === 'start') { this.on.start && this.on.start(d, from); return; } this.on.msg && this.on.msg(d, from); },
      error: (c, m) => this.on.error && this.on.error(m),
    };
    const r = await room.open(code, asHost, {});
    this._list();
    return r;
  }
  _list() {
    if (!this.room) return;
    const me = { id: this.room.id, name: this.room.name, info: this.room.info, me: true };
    this.players = [me, ...this.room.players()].sort((a, b) => a.id - b.id);
    this.on.players && this.on.players(this.players);
  }
  send(d, to) { if (this.room) this.room.send(d, to); }
  leave() { if (this.room) this.room.leave(); this.room = null; this.players = []; }
}
