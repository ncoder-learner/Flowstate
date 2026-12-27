/**
 * FLOWSTATE SHOWDOWN: ONLINE 1v1, rooms and the connection (Phase 6).
 * A room is a five-letter invite code on a small relay (server/rooms.mjs). The relay only passes the two connection
 * notes; after that the browsers talk to each other directly over WebRTC and the relay is out of it.
 * The joiner writes the offer and the host answers it, so a room can wait as long as it likes.
 */
import { NET_VERSION, NetMatch, type LobbyEvent, type Wire } from './NetMatch';

const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
const API = (env?.VITE_ROOMS_URL || '/rooms').replace(/\/$/, '');
const ICE: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }];
const CONNECT_TIME = 20000, POLL = 1200;

export type OnlineState = 'off' | 'opening' | 'waiting' | 'joining' | 'connected' | 'failed';
export const cleanCode = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);

async function api(path: string, body?: unknown): Promise<Record<string, unknown>> {
  let r: Response;
  try { r = await fetch(API + path, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); }
  catch { throw new Error('CAN\'T REACH THE ROOM SERVER'); }
  if (r.status === 404 && (r.headers.get('content-type') || '').includes('json')) throw new Error('NO ROOM WITH THAT CODE');
  if (r.status === 409) throw new Error('THAT ROOM IS FULL');
  if (!r.ok || !(r.headers.get('content-type') || '').includes('json')) throw new Error('ONLINE IS NOT SET UP ON THIS SITE YET');
  return r.json();
}
const sleep = (ms: number) => new Promise<void>(done => setTimeout(done, ms));

/** Everything the note needs is in it once the candidates are gathered (or time is up). */
async function gathered(pc: RTCPeerConnection): Promise<string> {
  if (pc.iceGatheringState !== 'complete') await Promise.race([sleep(2500), new Promise<void>(done => pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') done(); }))]);
  return pc.localDescription!.sdp;
}

function connect(): { pc: RTCPeerConnection; wire: Wire; opened: Promise<void> } {
  const pc = new RTCPeerConnection({ iceServers: ICE });
  const state = pc.createDataChannel('state', { negotiated: true, id: 0, ordered: false, maxRetransmits: 0 }), events = pc.createDataChannel('events', { negotiated: true, id: 1 });
  state.binaryType = 'arraybuffer';
  let closed = false;
  const wire: Wire = {
    sendState(d) { if (state.readyState === 'open' && state.bufferedAmount < 4000) state.send(d as Float64Array<ArrayBuffer>); },
    sendEvent(t) { if (events.readyState === 'open') events.send(t); },
    onState() {}, onEvent() {}, onClose() {},
    // A moment for the goodbye to leave.
    close() { setTimeout(() => pc.close(), 200); },
  };
  const gone = () => { if (!closed) { closed = true; wire.onClose(); } };
  state.onmessage = e => { if (e.data instanceof ArrayBuffer && e.data.byteLength % 8 === 0) wire.onState(new Float64Array(e.data)); };
  events.onmessage = e => { if (typeof e.data === 'string') wire.onEvent(e.data); };
  events.onclose = gone;
  pc.addEventListener('connectionstatechange', () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') gone(); });
  const opened = new Promise<void>((done, fail) => {
    let left = 2; const one = () => { if (--left === 0) done(); };
    state.onopen = one; events.onopen = one;
    pc.addEventListener('connectionstatechange', () => { if (pc.connectionState === 'failed') fail(new Error('COULD NOT CONNECT THE TWO OF YOU. ONE NETWORK MAY BLOCK IT')); });
    setTimeout(() => fail(new Error('COULD NOT CONNECT THE TWO OF YOU. ONE NETWORK MAY BLOCK IT')), CONNECT_TIME);
  });
  opened.catch(() => pc.close());
  return { pc, wire, opened };
}

export class Online {
  state: OnlineState = 'off';
  code = ''; error = '';
  match: NetMatch | null = null;
  /** Ready for the next round: us, them. */
  ready: [boolean, boolean] = [false, false];
  /** Something to redraw; and a round to start (`match.startAt` is set). */
  onChange: () => void = () => {};
  onStart: () => void = () => {};
  /** In a run or a fight: the game sends its own packets. */
  playing = false;
  private turn = 0;
  private beat = 0;

  private set(state: OnlineState, error = ''): void { this.state = state; this.error = error; this.onChange(); }

  /** Open a room and wait in it for as long as it takes. */
  async host(): Promise<void> {
    this.leave(); const turn = this.turn; this.set('opening');
    try {
      const room = await api('', {});
      if (turn !== this.turn) return;
      this.code = String(room.code); this.set('waiting');
      for (;;) {
        await sleep(POLL);
        if (turn !== this.turn) return;
        let note: Record<string, unknown>;
        // A dropped poll is not the end of the room.
        try { note = await api(`/${this.code}/offer?key=${room.key}`); } catch (e) { if (e instanceof Error && e.message.startsWith('NO ROOM')) throw new Error('THE ROOM RAN OUT. OPEN A NEW ONE'); continue; }
        if (typeof note.offer !== 'string' || turn !== this.turn) continue;
        const { pc, wire, opened } = connect();
        try {
          await pc.setRemoteDescription({ type: 'offer', sdp: note.offer });
          await pc.setLocalDescription(await pc.createAnswer());
          await api(`/${this.code}/answer`, { key: room.key, answer: await gathered(pc) });
          await opened;
        } catch { pc.close(); if (turn !== this.turn) return; await api(`/${this.code}/again`, { key: room.key }); continue; } // it did not work out: keep the room open
        if (turn !== this.turn) { pc.close(); return; }
        this.linked(wire, true);
        return;
      }
    } catch (e) { if (turn === this.turn) this.set('failed', e instanceof Error ? e.message : 'SOMETHING WENT WRONG'); }
  }

  async join(code: string): Promise<void> {
    this.leave(); const turn = this.turn; this.code = cleanCode(code);
    if (this.code.length !== 5) { this.set('failed', 'THE CODE HAS 5 LETTERS'); return; }
    this.set('joining');
    let link: ReturnType<typeof connect> | null = null;
    try {
      await api('/' + this.code);
      link = connect(); const { pc, wire, opened } = link;
      await pc.setLocalDescription(await pc.createOffer());
      const { ticket } = await api(`/${this.code}/offer`, { offer: await gathered(pc) });
      for (;;) {
        if (turn !== this.turn) { pc.close(); return; }
        const note = await api(`/${this.code}/answer?ticket=${ticket}`);
        if (typeof note.answer === 'string') { await pc.setRemoteDescription({ type: 'answer', sdp: note.answer }); break; }
        await Promise.race([sleep(700), opened]);
      }
      await opened;
      if (turn !== this.turn) { pc.close(); return; }
      this.linked(wire, false);
    } catch (e) { link?.pc.close(); if (turn === this.turn) this.set('failed', e instanceof Error ? e.message : 'SOMETHING WENT WRONG'); }
  }

  private linked(wire: Wire, host: boolean): void {
    const m = this.match = new NetMatch(wire, host, () => performance.now() / 1000);
    this.ready = [false, false]; this.playing = false;
    m.onLobby = e => this.lobby(e);
    m.send({ k: 'hello', v: NET_VERSION });
    this.beat = window.setInterval(() => { if (m.gone) this.dropped(); else if (!this.playing) { m.heartbeat(); this.tryStart(); } }, 100);
    this.set('connected');
  }
  private lobby(e: LobbyEvent): void {
    const m = this.match;
    if (!m) return;
    if (e.k === 'hello' && e.v !== NET_VERSION) { this.leave(); this.set('failed', 'YOU HAVE DIFFERENT VERSIONS. BOTH RELOAD THE PAGE'); }
    else if (e.k === 'ready') { this.ready[1] = true; this.onChange(); this.tryStart(); }
    else if (e.k === 'start' && !m.host) this.begin(e.round, m.toLocal(e.at));
    else if (e.k === 'bye') { m.gone = true; this.dropped(); }
  }
  /** PLAY or REMATCH: the round starts when both have said so. */
  setReady(): void { if (this.match && !this.ready[0]) { this.ready[0] = true; this.match.send({ k: 'ready' }); this.onChange(); this.tryStart(); } }
  private tryStart(): void {
    const m = this.match;
    if (!m?.host || !this.ready[0] || !this.ready[1] || !m.synced) return;
    const at = m.now() + 3.4;
    m.send({ k: 'start', at, round: m.round + 1 }); this.begin(m.round + 1, at);
  }
  private begin(round: number, at: number): void { this.ready = [false, false]; this.playing = true; this.match!.begin(round, at); this.onStart(); }
  /** They left. A match in progress goes on against a bot (the game does that itself). */
  private dropped(): void { if (!this.match) return; clearInterval(this.beat); this.match = null; this.playing = false; this.set('off', 'THEY LEFT'); }
  leave(): void {
    this.turn++; clearInterval(this.beat); this.match?.close(); this.match = null; this.playing = false; this.ready = [false, false];
    this.state = 'off'; this.error = ''; this.code = '';
  }
}
