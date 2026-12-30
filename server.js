
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static("public"));

const rooms = new Map();

function createFleet() {
  return [5, 4, 3, 3, 2];
}

function createBoard() {
  return Array.from({ length: 10 }, () => Array(10).fill(""));
}

function randomFleet() {
  const board = createBoard();
  const ships = createFleet();

  for (const size of ships) {
    let placed = false;

    while (!placed) {
      const horizontal = Math.random() < 0.5;
      const row = Math.floor(Math.random() * 10);
      const col = Math.floor(Math.random() * 10);

      const cells = [];

      for (let i = 0; i < size; i++) {
        const r = row + (horizontal ? 0 : i);
        const c = col + (horizontal ? i : 0);

        if (r >= 10 || c >= 10) break;
        cells.push([r, c]);
      }

      if (cells.length !== size) continue;

      const valid = cells.every(([r, c]) => {
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            const nr = r + dr;
            const nc = c + dc;

            if (
              nr >= 0 && nr < 10 &&
              nc >= 0 && nc < 10 &&
              board[nr][nc] === "S"
            ) return false;
          }
        }
        return true;
      });

      if (!valid) continue;

      cells.forEach(([r, c]) => board[r][c] = "S");
      placed = true;
    }
  }

  return board;
}

function makePlayer(socket, name) {
  return {
    id: socket.id,
    name: String(name || "Игрок").slice(0, 18),
    board: randomFleet(),
    shots: createBoard(),
    ready: true
  };
}

function getRoomFor(socket) {
  for (const room of rooms.values()) {
    if (room.players.some(p => p.id === socket.id)) return room;
  }
  return null;
}

function publicState(room) {
  return {
    code: room.code,
    players: room.players.map(p => ({
      name: p.name,
      ready: p.ready
    })),
    started: room.started,
    turn: room.turn,
    winner: room.winner
  };
}

function sendState(room) {
  room.players.forEach(p => {
    io.to(p.id).emit("roomState", {
      ...publicState(room),
      yourTurn: room.players[room.turn]?.id === p.id,
      opponent: room.players.find(x => x.id !== p.id)?.name || null
    });
  });
}

io.on("connection", socket => {
  socket.on("createRoom", name => {
    const code = Math.random().toString(36).slice(2, 7).toUpperCase();

    const room = {
      code,
      players: [makePlayer(socket, name)],
      started: false,
      turn: 0,
      winner: null
    };

    rooms.set(code, room);
    socket.join(code);
    socket.emit("roomCreated", { code });
    sendState(room);
  });

  socket.on("joinRoom", ({ code, name }) => {
    code = String(code || "").trim().toUpperCase();
    const room = rooms.get(code);

    if (!room) {
      socket.emit("gameError", "Комната не найдена");
      return;
    }

    if (room.players.length >= 2 || room.started) {
      socket.emit("gameError", "Комната уже заполнена");
      return;
    }

    room.players.push(makePlayer(socket, name));
    socket.join(code);
    sendState(room);
  });

  socket.on("startGame", () => {
    const room = getRoomFor(socket);
    if (!room || room.players.length !== 2) return;

    room.started = true;
    room.turn = 0;
    sendState(room);
  });

  socket.on("shoot", ({ row, col }) => {
    const room = getRoomFor(socket);
    if (!room || !room.started || room.winner) return;

    const player = room.players[room.turn];
    if (player.id !== socket.id) return;

    row = Number(row);
    col = Number(col);

    if (
      !Number.isInteger(row) || !Number.isInteger(col) ||
      row < 0 || row > 9 || col < 0 || col > 9
    ) return;

    const opponent = room.players.find(p => p.id !== socket.id);
    if (player.shots[row][col]) return;

    const hit = opponent.board[row][col] === "S";

    player.shots[row][col] = hit ? "H" : "M";

    if (hit) {
      opponent.board[row][col] = "X";

      const remaining = opponent.board.flat().filter(x => x === "S").length;
      if (remaining === 0) room.winner = player.id;
    }

    io.to(player.id).emit("shotResult", {
      row, col, hit
    });

    io.to(opponent.id).emit("incomingShot", {
      row, col, hit
    });

    if (!hit && !room.winner) {
      room.turn = room.players.findIndex(p => p.id !== socket.id);
    }

    sendState(room);
  });

  socket.on("disconnect", () => {
    const room = getRoomFor(socket);
    if (!room) return;

    room.players.forEach(p => {
      if (p.id !== socket.id) {
        io.to(p.id).emit("opponentLeft");
      }
    });

    rooms.delete(room.code);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Морской бой запущен на порту ${PORT}`);
});
