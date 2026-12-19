// p2p.js — Hallway Escape online rooms with NO game server. The players' pages talk to each other directly (WebRTC data
// channels) and find each other through free public signalling (vendored Trystero: Nostr relays + WebTorrent trackers
// at the same time, so if one kind is down the other still works).
//
// Adapted from the room-server emulation of an earlier game. A room is the Trystero room named after the 5-letter code:
//   - whoever created the room is the host; everybody introduces themselves to everybody ('hi')
//   - the host turns away a 9th player ('full')
//   - when the host is gone, the player with the LOWEST id takes over (every page works that out the same way)
//   - two hosts after a network split: the one who took over last keeps it
//   - a dropped connection is not "gone" until AWAY_KEEP passes with no way back (Trystero reconnects by itself and the
//     same player on a new connection carries straight on); silence counts after HOST_SILENT / SILENT
// Nothing personal is sent: only the name typed in the game, the species, game state and chat text.
//
// Requirements: RTCPeerConnection (WebRTC), WebSocket (to reach relays/trackers) and crypto.subtle (both strategies hash
// the room topic with SHA-1 and encrypt the WebRTC offers/answers with AES-GCM; Nostr also signs with schnorr/SHA-256).
// crypto.subtle only exists in a secure context (https, localhost, or a WKWebView custom scheme that WebKit treats as
// secure — rseek:// is, on macOS 26 at least; see support()).
//
// API
//   support() -> { ok, reason }
//   newCode() -> 'ABCDE'
//   const r = new P2PRoom({ id, name, info })        id: positive integer, unique per page (lowest id = next host)
//   r.on = { peer(p, fresh), peerLeave(p, why), host(newId, oldId), data(d, fromId), error(code, msg) }
//        p = { id, name, info }   why = 'left' | 'lost'
//   await r.open(code, asHost, { meta, rejoin }) -> { code, hostId, meta, players: [{id,name,info}] }   (rejects Error .code)
//   r.send(obj, toId?)   game message to everyone (or one player)
//   r.setInfo(info)      tell everybody new info (e.g. species)
//   r.hostId, r.isHost, r.joined, r.code, r.meta, r.players()
//   r.leave()
export const APP_ID = 'hallway-escape-v1';
const NOSTR = ['wss://nos.lol', 'wss://relay.primal.net', 'wss://relay.nostr.net', 'wss://nostr.sathoarder.com', 'wss://relay.snort.social', 'wss://relay.damus.io'];
const TRACKERS = ['wss://tracker.openwebtorrent.com', 'wss://tracker.webtorrent.dev'];
export const MAX = 4;            // players in a room
const NAME_MAX = 20;
const JOIN_WAIT = 15000, REJOIN_WAIT = 25000;   // ms to find the host
const AWAY_KEEP = 25000, HOST_SILENT = 20000, SILENT = 60000;
const now = () => Date.now();
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';      // no I / O (they look like 1 / 0)
export const newCode = () => Array.from({ length: 5 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
export const cleanName = s => String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f<>&"'`\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX) || 'Player';

// can this page do it?
export function support() {
  const g = globalThis;
  if (typeof g.RTCPeerConnection === 'undefined') return { ok: false, reason: 'Online play needs WebRTC (peer-to-peer connections), which this browser or app does not offer.' };
  if (typeof g.WebSocket === 'undefined') return { ok: false, reason: 'Online play needs WebSockets to find other players, which are missing here.' };
  if (g.isSecureContext === false) return { ok: false, reason: 'Online play needs a secure page (https, or the Mac app) — this page is not one, so the browser turns off the encryption it needs.' };
  if (!(g.crypto && g.crypto.subtle && g.crypto.getRandomValues)) return { ok: false, reason: 'Online play needs Web Crypto (crypto.subtle), which this browser or app does not offer.' };
  return { ok: true, reason: '' };
}

let libs = null;   // the vendored Trystero strategies, loaded on first use (single player never loads them)
function loadLibs() {
  if (!libs) libs = Promise.allSettled([import('./vendor/trystero/nostr.js'), import('./vendor/trystero/torrent.js')])
    .then(r => { r.forEach(x => x.status === 'rejected' && console.warn('p2p: strategy failed to load', x.reason)); return r.filter(x => x.status === 'fulfilled').map(x => x.value); });
  return libs;
}

// one room over every strategy that loaded: a peer may show up on several; we talk to it through the first
async function joinAll(code, on) {
  const strats = await loadLibs();
  if (!strats.length) throw new Error('could not load the networking code');
  const rooms = [], where = new Map();   // peerId -> Set of room indexes
  strats.forEach((S, i) => {
    let R;
    try { R = S.joinRoom({ appId: APP_ID, relayUrls: i === 0 ? NOSTR : TRACKERS }, code); } catch (e) { console.warn('p2p join', e); return; }
    const k = rooms.length;
    const [send, get] = R.makeAction('rs');
    rooms.push({ R, send });
    R.onPeerJoin(id => { let s = where.get(id); const fresh = !s || !s.size; if (!s) where.set(id, s = new Set()); s.add(k); if (fresh) on.join(id); });
    R.onPeerLeave(id => { const s = where.get(id); if (!s) return; s.delete(k); if (!s.size) { where.delete(id); on.leave(id); } });
    get((d, id) => on.data(d, id));
  });
  if (!rooms.length) throw new Error('could not join');
  return {
    send(d, to) {   // to: peerId, an array of them, or null for everyone
      const list = to == null ? [...where.keys()] : Array.isArray(to) ? to : [to];
      const by = new Map();
      for (const id of list) { const s = where.get(id); if (!s || !s.size) continue; const k = [...s][0]; (by.get(k) || by.set(k, []).get(k)).push(id); }
      for (const [k, ids] of by) try { rooms[k].send(d, ids); } catch (e) { console.warn('p2p send', e); }
    },
    peers: () => [...where.keys()],
    leave() { for (const r of rooms) try { r.R.leave(); } catch { } where.clear(); },
  };
}

const mkErr = (code, msg) => Object.assign(new Error(msg), { code });

export class P2PRoom {
  constructor(opts = {}) {
    this.id = opts.id || (1 + Math.floor(Math.random() * 2147483000));
    this.name = cleanName(opts.name);
    this.info = opts.info || {};
    this.on = {};
    this.R = null;
    this._tick = null;
  }
  get hostId() { return this.R ? this.R.hostId : 0; }
  get isHost() { return !!this.R && this.R.joined && this.R.hostId === this.id; }
  get joined() { return !!this.R && this.R.joined; }
  get code() { return this.R ? this.R.code : null; }
  get meta() { return this.R ? this.R.meta : null; }
  players() { return this.R ? [...this.R.peers.values()].filter(p => p.ok).map(p => ({ id: p.id, name: p.name, info: p.info })) : []; }

  open(code, asHost, opts = {}) {
    if (this.R) this._leave();
    return new Promise((resolve, reject) => {
      const R = this.R = { code, joined: false, hostId: asHost ? this.id : 0, since: asHost ? now() : 0, meta: opts.meta || {}, peers: new Map(), net: null, rejoin: !!opts.rejoin, resolve, reject };
      if (!this._tick) this._tick = setInterval(() => this._heartbeat(), 2000);
      joinAll(code, {
        join: peer => { if (this.R !== R) return; const q = R.peers.get(peer); if (q) q.awayT = 0; this._to(peer, this._hi()); },
        leave: peer => { if (this.R !== R) return; this._lost(peer); },
        data: (d, peer) => { if (this.R !== R || !d || typeof d !== 'object') return; try { this._msg(d, peer); } catch (e) { console.error('p2p msg', d && d.x, e); } },
      }).then(net => {
        if (this.R !== R) { net.leave(); return; }
        R.net = net;
        for (const peer of net.peers()) this._to(peer, this._hi());
        if (asHost) this._joined();
        else R.waitT = setTimeout(() => this._noHost(), R.rejoin ? REJOIN_WAIT : JOIN_WAIT);
      }, e => {
        console.warn('p2p', e);
        if (this.R === R) this._fail('offline', 'Could not reach the internet to find other players. Check your connection and try again.');
      });
    });
  }
  send(d, toId) {
    const R = this.R; if (!R || !R.joined) return;
    if (toId != null) { const p = this._byId(toId); if (p) this._to(p.peer, { x: 'g', d }); }
    else this._bcast({ x: 'g', d });
  }
  setInfo(info) { this.info = info || {}; if (this.R && this.R.joined) this._hiAll(true); }
  setName(name) { this.name = cleanName(name); if (this.R && this.R.joined) this._hiAll(true); }
  leave() { this._leave(); clearInterval(this._tick); this._tick = null; }

  // ------------------------------------------------------------ internals
  _hi(rename = false) {
    const R = this.R, host = R && R.hostId === this.id;
    return { x: 'hi', id: this.id, name: this.name, info: this.info, host: R ? R.hostId : 0, room: host && R.joined ? { meta: R.meta, n: this._count(), since: R.since } : null, rename };
  }
  _hiAll(rename) { this._bcast(this._hi(rename)); }
  _count() { let n = 1; for (const p of this.R.peers.values()) if (p.ok) n++; return n; }
  _byId(id) { if (!this.R) return null; for (const p of this.R.peers.values()) if (p.id === id) return p; return null; }
  _to(peer, d) { const R = this.R; if (R && R.net) R.net.send(d, peer); }
  _bcast(d) { const R = this.R; if (!R || !R.net) return; const to = [...R.peers.values()].filter(p => p.ok).map(p => p.peer); if (to.length) R.net.send(d, to); }
  _pub(p) { return { id: p.id, name: p.name, info: p.info }; }
  _joined() {
    const R = this.R; R.joined = true; clearTimeout(R.waitT);
    const res = R.resolve; R.resolve = R.reject = null;
    if (res) res({ code: R.code, hostId: R.hostId, meta: R.meta, players: this.players() });
  }
  _fail(code, msg) {
    const R = this.R, rej = R && R.reject;
    if (R) R.resolve = R.reject = null;
    this._leave();
    if (rej) rej(mkErr(code, msg)); else this.on.error && this.on.error(code, msg);
  }
  _setHost(id) {
    const R = this.R; if (!R || R.hostId === id) return;
    const old = R.hostId; R.hostId = id; if (id === this.id) R.since = now();
    if (R.joined) this.on.host && this.on.host(id, old);
  }
  // nobody answered as the host. On a rejoin (we lost the room), if the others are here, the lowest id carries on as host
  _noHost() {
    const R = this.R; if (!R || R.joined) return;
    const others = [...R.peers.values()].filter(p => p.ok);
    if (R.rejoin && others.length) { R.hostId = Math.min(this.id, ...others.map(p => p.id)); if (R.hostId === this.id) R.since = now(); this._joined(); this._hiAll(true); return; }
    this._fail('noroom', `Couldn't find room ${R.code}. Check the code — and the host has to be in the room.`);
  }
  _msg(d, peer) {
    const R = this.R; let p = R.peers.get(peer);
    if (d.x === 'hi') {
      const id = +d.id; if (!id || id === this.id) return;
      // the same player on a new connection: forget the old one quietly
      for (const [k, q] of R.peers) if (q.id === id && k !== peer) { R.peers.delete(k); p = p || { ...q, peer }; }
      const fresh = !p || !p.ok;
      if (!p) p = { id, name: 'Player', peer, info: {} };
      p.peer = peer; p.id = id; p.name = cleanName(d.name); p.info = d.info && typeof d.info === 'object' ? d.info : {}; p.last = now(); p.awayT = 0;
      R.peers.set(peer, p);
      // the host turns away a 9th player
      if (fresh && R.hostId === this.id && R.joined && this._count() >= MAX && !p.ok) { this._to(peer, { x: 'full' }); R.peers.delete(peer); return; }
      const wasOk = p.ok; p.ok = true;
      if (d.room && d.host === id) {   // they say they're the host
        if (R.hostId === this.id && R.joined) {
          // two hosts (we lost touch and someone took over): the one who took over last keeps it
          const theirs = d.room.since || 0, mine = R.since || 0;
          if (theirs > mine || (theirs === mine && id < this.id)) { R.meta = d.room.meta || R.meta; this._setHost(id); } else this._to(peer, this._hi());
        } else {
          R.meta = d.room.meta || R.meta;
          if (!R.joined) {
            R.hostId = id; this._joined(); this._hiAll(true);
            this.on.peer && this.on.peer(this._pub(p), true);
            return;
          }
          this._setHost(id);
        }
      }
      if (R.joined && (!wasOk || d.rename)) this.on.peer && this.on.peer(this._pub(p), !wasOk);
      return;
    }
    if (d.x === 'who') { this._to(peer, this._hi()); return; }
    if (!p || !p.ok) { this._to(peer, { x: 'who' }); this._to(peer, this._hi()); return; }   // not introduced yet: introduce again
    p.last = now(); p.awayT = 0;
    switch (d.x) {
      case 'g': if (R.joined) this.on.data && this.on.data(d.d, p.id); break;
      case 'host': if (p.id === R.hostId) this._setHost(+d.id); break;
      case 'bye': this._drop(peer, 'left'); break;
      case 'full': if (!R.joined) this._fail('full', `That room is full (${MAX} players).`); break;
      case 'pg': break;
    }
  }
  _lost(peer) {   // a connection closed: they get AWAY_KEEP to come back (the heartbeat decides)
    const R = this.R, p = R && R.peers.get(peer); if (!p) return;
    if (!p.ok) { R.peers.delete(peer); return; }
    p.awayT = p.awayT || now();
  }
  _drop(peer, why) {
    const R = this.R, p = R && R.peers.get(peer); if (!p) return;
    R.peers.delete(peer);
    if (!p.ok) return;
    if (R.joined) this.on.peerLeave && this.on.peerLeave(this._pub(p), why);
    if (p.id === R.hostId && R.joined) {   // the host is gone: the lowest id left takes over
      const ids = [this.id, ...[...R.peers.values()].filter(q => q.ok).map(q => q.id)];
      this._setHost(Math.min(...ids));
    }
  }
  _heartbeat() {
    const R = this.R; if (!R || !R.net) return;
    if (R.joined) this._bcast({ x: 'pg' });
    const t = now();
    // this page was frozen for a while (background tab, slow load): nobody counts as silent for that time
    if (this._hbT && t - this._hbT > 5000) for (const p of R.peers.values()) { p.last = Math.max(p.last || 0, t); if (p.awayT) p.awayT = Math.max(p.awayT, t); }
    this._hbT = t;
    for (const [peer, p] of [...R.peers]) {
      if (!p.ok) continue;
      if (p.awayT && t - p.awayT > AWAY_KEEP) { this._drop(peer, 'lost'); continue; }
      if (t - (p.last || t) > (p.id === R.hostId ? HOST_SILENT : SILENT)) this._drop(peer, 'lost');
    }
  }
  _leave() {
    const R = this.R; if (!R) return;
    clearTimeout(R.waitT);
    try { if (R.net) { this._bcast({ x: 'bye' }); const n = R.net; setTimeout(() => n.leave(), 150); } } catch { }
    this.R = null;
    if (R.reject) { const rej = R.reject; R.resolve = R.reject = null; rej(mkErr('cancelled', 'Left the room.')); }
  }
}
export const _test = { APP_ID, NOSTR, TRACKERS };
