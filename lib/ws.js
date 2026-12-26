'use strict';
/* Minimal RFC 6455 WebSocket implementation (server + test client).
   Zero dependencies so the game deploys anywhere Node runs. */
const crypto = require('crypto');
const net = require('net');
const { EventEmitter } = require('events');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function acceptKey(key) {
  return crypto.createHash('sha1').update(key + GUID).digest('base64');
}

function encodeFrame(opcode, payload, mask) {
  const len = payload.length;
  let header;
  if (len < 126) { header = Buffer.alloc(2); header[1] = len; }
  else if (len < 65536) { header = Buffer.alloc(4); header[1] = 126; header.writeUInt16BE(len, 2); }
  else { header = Buffer.alloc(10); header[1] = 127; header.writeBigUInt64BE(BigInt(len), 2); }
  header[0] = 0x80 | opcode;
  if (!mask) return Buffer.concat([header, payload]);
  header[1] |= 0x80;
  const maskKey = crypto.randomBytes(4);
  const masked = Buffer.alloc(len);
  for (let i = 0; i < len; i++) masked[i] = payload[i] ^ maskKey[i & 3];
  return Buffer.concat([header, maskKey, masked]);
}

class WSConnection extends EventEmitter {
  constructor(socket, isClient) {
    super();
    this.socket = socket;
    this.isClient = !!isClient;
    this.buffer = Buffer.alloc(0);
    this.fragments = [];
    this.fragmentOpcode = 0;
    this.open = true;
    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => this._closed());
    socket.on('error', () => this._closed());
  }
  _closed() {
    if (!this.open) return;
    this.open = false;
    this.emit('close');
  }
  _onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      const frame = this._tryParseFrame();
      if (!frame) break;
      const { fin, opcode, payload } = frame;
      if (opcode === 0x8) { // close
        try { this.socket.write(encodeFrame(0x8, Buffer.alloc(0), this.isClient)); } catch (e) {}
        this.socket.end();
        this._closed();
        return;
      }
      if (opcode === 0x9) { // ping -> pong
        try { this.socket.write(encodeFrame(0xA, payload, this.isClient)); } catch (e) {}
        continue;
      }
      if (opcode === 0xA) { this.emit('pong'); continue; }
      if (opcode === 0x0) { // continuation
        this.fragments.push(payload);
        if (fin) {
          const full = Buffer.concat(this.fragments);
          this.fragments = [];
          this.emit('message', full.toString('utf8'));
        }
        continue;
      }
      if (opcode === 0x1 || opcode === 0x2) {
        if (!fin) { this.fragments = [payload]; this.fragmentOpcode = opcode; continue; }
        this.emit('message', payload.toString('utf8'));
      }
    }
  }
  _tryParseFrame() {
    const buf = this.buffer;
    if (buf.length < 2) return null;
    const fin = (buf[0] & 0x80) !== 0;
    const opcode = buf[0] & 0x0f;
    const masked = (buf[1] & 0x80) !== 0;
    let len = buf[1] & 0x7f;
    let offset = 2;
    if (len === 126) {
      if (buf.length < offset + 2) return null;
      len = buf.readUInt16BE(offset); offset += 2;
    } else if (len === 127) {
      if (buf.length < offset + 8) return null;
      len = Number(buf.readBigUInt64BE(offset)); offset += 8;
    }
    if (len > 1024 * 1024) { this.socket.destroy(); return null; } // 1MB cap
    let maskKey = null;
    if (masked) {
      if (buf.length < offset + 4) return null;
      maskKey = buf.slice(offset, offset + 4); offset += 4;
    }
    if (buf.length < offset + len) return null;
    let payload = buf.slice(offset, offset + len);
    if (maskKey) {
      payload = Buffer.from(payload);
      for (let i = 0; i < payload.length; i++) payload[i] ^= maskKey[i & 3];
    }
    this.buffer = buf.slice(offset + len);
    return { fin, opcode, payload };
  }
  send(text) {
    if (!this.open) return;
    try { this.socket.write(encodeFrame(0x1, Buffer.from(text, 'utf8'), this.isClient)); }
    catch (e) { this._closed(); }
  }
  ping() {
    if (!this.open) return;
    try { this.socket.write(encodeFrame(0x9, Buffer.alloc(0), this.isClient)); } catch (e) {}
  }
  close() {
    if (!this.open) return;
    try { this.socket.write(encodeFrame(0x8, Buffer.alloc(0), this.isClient)); } catch (e) {}
    this.socket.end();
    this._closed();
  }
}

/* Attach to an http.Server. onConnection(conn, req) */
function attachWebSocketServer(httpServer, onConnection) {
  httpServer.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    if (!key) { socket.destroy(); return; }
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      'Sec-WebSocket-Accept: ' + acceptKey(key) + '\r\n\r\n'
    );
    socket.setNoDelay(true);
    onConnection(new WSConnection(socket, false), req);
  });
}

/* Minimal client, used by the automated tests (and usable anywhere). */
function connectWebSocket(url) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const port = u.port ? Number(u.port) : 80;
    const socket = net.connect(port, u.hostname);
    const key = crypto.randomBytes(16).toString('base64');
    let handshaken = false;
    let head = Buffer.alloc(0);
    socket.on('connect', () => {
      socket.write(
        'GET ' + (u.pathname || '/') + ' HTTP/1.1\r\n' +
        'Host: ' + u.host + '\r\n' +
        'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
        'Sec-WebSocket-Key: ' + key + '\r\n' +
        'Sec-WebSocket-Version: 13\r\n\r\n'
      );
    });
    socket.on('data', function onData(chunk) {
      if (handshaken) return;
      head = Buffer.concat([head, chunk]);
      const idx = head.indexOf('\r\n\r\n');
      if (idx === -1) return;
      handshaken = true;
      socket.removeListener('data', onData);
      const conn = new WSConnection(socket, true);
      const rest = head.slice(idx + 4);
      if (rest.length) conn._onData(rest);
      resolve(conn);
    });
    socket.on('error', reject);
  });
}

module.exports = { attachWebSocketServer, connectWebSocket, WSConnection };
