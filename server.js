const WebSocket = require('ws');

const PORT = process.env.PORT || 8080;
const wss = new WebSocket.Server({ port: PORT });

// code -> { code, hostId, host, raceLaps, started, players: [], sockets: Set<WebSocket> }
const rooms = new Map();

function safeSend(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function publicRoom(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    host: room.host,
    raceLaps: room.raceLaps,
    started: room.started,
    players: room.players
  };
}

function broadcastRoom(room, payload) {
  const msg = JSON.stringify(payload);
  for (const client of room.sockets) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(msg);
    }
  }
}

function generateCode() {
  let code = '';
  do {
    code = String(Math.floor(100000 + Math.random() * 900000));
  } while (rooms.has(code));
  return code;
}

wss.on('connection', (ws) => {
  ws.meta = { code: null, playerId: null };

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch (_) {
      return;
    }

    if (msg.type === 'host_room') {
      const code = generateCode();
      const player = {
        id: msg.player.id,
        name: msg.player.name || 'Player',
        color: msg.player.color || '#0066FF'
      };
      const room = {
        code,
        hostId: player.id,
        host: player.name,
        raceLaps: Math.max(1, Math.min(50, parseInt(msg.raceLaps, 10) || 1)),
        started: false,
        players: [player],
        sockets: new Set([ws])
      };
      rooms.set(code, room);
      ws.meta = { code, playerId: player.id };
      safeSend(ws, { type: 'room_hosted', room: publicRoom(room) });
      return;
    }

    if (msg.type === 'join_room') {
      const code = String(msg.code || '').replace(/\D/g, '').slice(0, 6);
      const room = rooms.get(code);
      if (!room) {
        safeSend(ws, { type: 'join_error', message: 'No active room matched that 6-digit code.' });
        return;
      }
      const player = {
        id: msg.player.id,
        name: msg.player.name || 'Player',
        color: msg.player.color || '#0066FF'
      };
      const existingIdx = room.players.findIndex(p => p.id === player.id);
      if (existingIdx >= 0) room.players[existingIdx] = player;
      else room.players.push(player);

      room.sockets.add(ws);
      ws.meta = { code, playerId: player.id };

      broadcastRoom(room, { type: 'room_update', room: publicRoom(room) });
      return;
    }

    if (msg.type === 'update_player') {
      const room = rooms.get(ws.meta.code);
      if (!room) return;
      const p = room.players.find(pl => pl.id === ws.meta.playerId);
      if (p) {
        if (msg.name) p.name = msg.name;
        if (msg.color) p.color = msg.color;
        if (room.hostId === p.id) room.host = p.name;
      }
      broadcastRoom(room, { type: 'room_update', room: publicRoom(room) });
      return;
    }

    if (msg.type === 'update_laps') {
      const room = rooms.get(ws.meta.code);
      if (!room || room.hostId !== ws.meta.playerId) return;
      room.raceLaps = Math.max(1, Math.min(50, parseInt(msg.raceLaps, 10) || 1));
      broadcastRoom(room, { type: 'room_update', room: publicRoom(room) });
      return;
    }

    if (msg.type === 'start_race') {
      const room = rooms.get(ws.meta.code);
      if (!room || room.hostId !== ws.meta.playerId) return;
      room.started = true;
      broadcastRoom(room, { type: 'race_started', room: publicRoom(room) });
      return;
    }

    if (msg.type === 'racer_progress') {
      const room = rooms.get(ws.meta.code);
      if (!room) return;
      broadcastRoom(room, {
        type: 'racer_progress',
        code: room.code,
        playerId: ws.meta.playerId,
        name: msg.name,
        dist: msg.dist,
        laneOffset: msg.laneOffset,
        finished: !!msg.finished,
        finishTime: msg.finishTime ?? null
      });
      return;
    }

    if (msg.type === 'leave_room') {
      cleanupSocket(ws);
    }
  });

  ws.on('close', () => cleanupSocket(ws));
});

function cleanupSocket(ws) {
  const { code, playerId } = ws.meta || {};
  if (!code || !rooms.has(code)) return;
  const room = rooms.get(code);
  room.sockets.delete(ws);
  room.players = room.players.filter(p => p.id !== playerId);

  if (room.players.length === 0 || room.hostId === playerId) {
    broadcastRoom(room, { type: 'room_closed', code });
    rooms.delete(code);
  } else {
    broadcastRoom(room, { type: 'room_update', room: publicRoom(room) });
  }
  ws.meta = { code: null, playerId: null };
}

console.log(`Car Race WebSocket server listening on wss://carrace-server.onrender.com');
