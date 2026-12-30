const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static("public"));

const rooms = new Map();
const SIZE = 10;

function makeFleet() {
  const ships = [4, 3, 3, 2, 2, 2, 1, 1, 1, 1];
  const board = Array.from({ length: SIZE }, () => Array(SIZE).fill(false));

  function canPlace(x, y, len, horizontal) {
    for (let i = 0; i < len; i++) {
      const xx = x + (horizontal ? i : 0);
      const yy = y + (horizontal ? 0 : i);
      if (xx >= SIZE || yy >= SIZE || board[yy][xx]) return false;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = xx + dx, ny = yy + dy;
          if (nx >= 0 && nx < SIZE && ny >= 0 && ny < SIZE && board[ny][nx]) return false;
        }
      }
    }
    return true;
  }

  for (const len of ships) {
    let placed = false;
    for (let tries = 0; tries < 500 && !placed; tries++) {
      const horizontal = Math.random() < 0.5;
      const x = Math.floor(Math.random() * SIZE);
      const y = Math.floor(Math.random() * SIZE);
      if (!canPlace(x, y, len, horizontal)) continue;
      for (let i = 0; i < len; i++) {
        board[y + (horizontal ? 0 : i)][x + (horizontal ? i : 0)] = true;
      }
      placed = true;
    }
  }
  return board;
}

function publicState(room) {
  return {
    players: room.players.map(p => ({ name: p.name, ready: true })),
    currentTurn: room.currentTurn,
    shots: room.shots,
    winner: room.winner
  };
}

function sendState(room) {
  room.players.forEach((p, index) => {
    const opponent = room.players[1 - index];
    io.to(p.id).emit("gameState", {
      ...publicState(room),
      yourIndex: index,
      ownBoard: room.boards[index],
      enemyShots: room.enemyShots[index],
      enemyName: opponent ? opponent.name : null
    });
  });
}

function roomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 5; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

io.on("connection", socket => {
  socket.on("createRoom", ({ name }, callback) => {
    let code;
    do { code = roomCode(); } while (rooms.has(code));
    const room = {
      players: [{ id: socket.id, name: String(name || "Игрок 1").slice(0, 18) }],
      boards: [makeFleet()],
      enemyShots: [[], []],
      shots: [],
      currentTurn: 0,
      winner: null
    };
    rooms.set(code, room);
    socket.join(code);
    callback({ ok: true, code });
    sendState(room);
  });

  socket.on("joinRoom", ({ code, name }, callback) => {
    code = String(code || "").trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) return callback({ ok: false, error: "Комната не найдена. Проверь код." });
    if (room.players.length >= 2) return callback({ ok: false, error: "В комнате уже два игрока." });
    room.players.push({ id: socket.id, name: String(name || "Игрок 2").slice(0, 18) });
    room.boards.push(makeFleet());
    socket.join(code);
    socket.data.roomCode = code;
    room.players[0].roomCode = code;
    callback({ ok: true, code });
    sendState(room);
  });

  socket.on("fire", ({ x, y }) => {
    const code = socket.data.roomCode || [...rooms.entries()].find(([, r]) => r.players.some(p => p.id === socket.id))?.[0];
    const room = rooms.get(code);
    if (!room || room.players.length !== 2 || room.winner) return;
    const index = room.players.findIndex(p => p.id === socket.id);
    if (index !== room.currentTurn) return;
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= SIZE || y < 0 || y >= SIZE) return;
    if (room.shots.some(s => s.by === index && s.x === x && s.y === y)) return;

    const hit = room.boards[1 - index][y][x];
    room.shots.push({ by: index, x, y, hit });
    room.enemyShots[1 - index].push({ x, y, hit });

    const hitCount = room.shots.filter(s => s.by === index && s.hit).length;
    if (hitCount >= 20) room.winner = index;
    else if (!hit) room.currentTurn = 1 - index;

    sendState(room);
  });

  socket.on("disconnect", () => {
    for (const [code, room] of rooms.entries()) {
      const index = room.players.findIndex(p => p.id === socket.id);
      if (index !== -1) {
        room.players.splice(index, 1);
        if (room.players.length === 0) rooms.delete(code);
        else {
          io.to(room.players[0].id).emit("opponentLeft");
          rooms.delete(code);
        }
      }
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Server started on ${PORT}`));
