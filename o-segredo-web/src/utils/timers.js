// Gerenciamento centralizado de timers por sala
const timerMap = new Map();

function setTimer(roomId, name, fn, delayMs) {
  const key = `${roomId}:${name}`;
  if (timerMap.has(key)) clearTimeout(timerMap.get(key));
  const id = setTimeout(fn, delayMs);
  timerMap.set(key, id);
  return id;
}

function clearTimer(roomId, name) {
  const key = `${roomId}:${name}`;
  if (timerMap.has(key)) {
    clearTimeout(timerMap.get(key));
    timerMap.delete(key);
  }
}

function clearAllRoomTimers(roomId) {
  for (const [key, id] of timerMap.entries()) {
    if (key.startsWith(`${roomId}:`)) {
      clearTimeout(id);
      timerMap.delete(key);
    }
  }
}

module.exports = { setTimer, clearTimer, clearAllRoomTimers };
