const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

const PORT = process.env.PORT || 8081;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '13572468';
const TOTAL_ROOMS = 8; // 0 到 7 組共 8 組
const GROUP_NAMES_FILE = path.join(__dirname, 'group_names.json');

// 讀取持久化自訂組名檔案
function loadSavedGroupNames() {
  try {
    if (fs.existsSync(GROUP_NAMES_FILE)) {
      const raw = fs.readFileSync(GROUP_NAMES_FILE, 'utf8');
      return JSON.parse(raw) || {};
    }
  } catch (err) {
    console.warn('[Storage] 讀取持久化組名失敗，使用預設值:', err.message);
  }
  return {};
}

// 永久儲存自訂組名至本機 JSON 檔案
function saveGroupNamesToFile() {
  try {
    const dataToSave = {};
    for (let i = 0; i < TOTAL_ROOMS; i++) {
      if (rooms[String(i)] && rooms[String(i)].groupName) {
        dataToSave[String(i)] = rooms[String(i)].groupName;
      }
    }
    fs.writeFileSync(GROUP_NAMES_FILE, JSON.stringify(dataToSave, null, 2), 'utf8');
  } catch (err) {
    console.error('[Storage] 寫入持久化組名檔案失敗:', err.message);
  }
}

// 設備在線狀態追蹤 (同一設備禁止開啟多個分頁或連線至多個房間)
// deviceId -> { socketId, tabId, groupId, role, name, joinedAt }
const activeDevices = new Map();

// 初始化 8 個房間狀態 (若有保存的自訂名稱則直接載入)
const savedGroupNames = loadSavedGroupNames();
const rooms = {};
for (let i = 0; i < TOTAL_ROOMS; i++) {
  const initialName = savedGroupNames[String(i)] || `第 ${i} 組`;
  rooms[String(i)] = {
    groupId: String(i),
    groupName: initialName, // 預設組別名稱或已持久化之自訂組名
    status: 'LOCKED', // 'LOCKED' | 'OPEN' | 'FINISHED'
    maxWinners: 1,    // 預設最低 1 位
    winners: [],      // [{ id, name, buzzTime, deltaMs, rank }]
    users: {},        // socketId -> { name, joinedAt }
    openedAt: null,
    autoLockTimer: null
  };
}

function getRoomState(groupId) {
  const room = rooms[groupId];
  if (!room) return null;
  return {
    groupId: room.groupId,
    groupName: room.groupName || `第 ${room.groupId} 組`,
    status: room.status,
    maxWinners: room.maxWinners,
    winners: room.winners,
    users: room.users,
    openedAt: room.openedAt
  };
}

// 靜態資源目錄
app.use(express.static(path.join(__dirname, 'public')));

// 根目錄導引頁面 (方便查看所有 8 組入口)
app.get('/', (req, res) => {
  // 禁止瀏覽器快取首頁 HTML，確保每次連線都能獲取伺服器最新隊名
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  let roomLinks = '';
  for (let i = 0; i < TOTAL_ROOMS; i++) {
    const currentGroupName = (rooms[String(i)] && rooms[String(i)].groupName) ? rooms[String(i)].groupName : `第 ${i} 組`;
    roomLinks += `
      <div style="background: rgba(13, 27, 54, 0.7); border: 1px solid rgba(0, 240, 255, 0.3); border-radius: 12px; padding: 14px 16px; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px;">
        <span id="lobby-group-name-${i}" style="font-weight: 700; font-size: 1.15rem; color: #00f0ff;">${currentGroupName}</span>
        <div style="display: flex; gap: 8px;">
          <a href="/${i}/user" style="display: inline-block; padding: 9px 16px; background: linear-gradient(135deg, #0088cc 0%, #00f0ff 100%); color: #031525; text-decoration: none; border-radius: 8px; font-weight: 700; font-size: 0.95rem;">📱 手機搶答端</a>
          <a href="/${i}/admin" style="display: inline-block; padding: 9px 16px; background: #37474f; color: white; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 0.95rem; border: 1px solid rgba(255,255,255,0.2);">🛡️ 關主控制台</a>
        </div>
      </div>
    `;
  }

  res.send(`
    <!DOCTYPE html>
    <html lang="zh-TW">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
      <title>❄️ 成語急轉彎 ❄️</title>
      <link rel="stylesheet" href="/css/common.css">
    </head>
    <body style="padding: 24px 16px 80px 16px; max-width: 650px; margin: 0 auto; overflow-y: auto;">
      <div class="snowfall"></div>
      <div class="ice-panel" style="padding: 22px; margin-bottom: 20px; text-align: center;">
        <h1 class="ice-title" style="margin-bottom: 8px;">❄️ 成語急轉彎 ❄️</h1>
        <p class="ice-subtitle">共支援 8 組團隊 (0 ~ 7) 同時在線獨立闖關</p>
      </div>
      <div class="ice-panel" style="padding: 20px 18px;">
        <h3 style="margin-bottom: 16px; color: var(--ice-white); display: flex; align-items: center; justify-content: space-between;">
          <span>🎯 請選擇進入的闖關遊戲：</span>
          <span style="font-size: 0.85rem; color: var(--cyan-neon);">共 8 組</span>
        </h3>
        ${roomLinks}
      </div>

      <script src="/socket.io/socket.io.js"></script>
      <script>
        // 1. 若使用者按「上一頁 / 返回」回到首頁 (bfcache 快取還原)，強制重整頁面以向伺服器拉取最新隊名
        window.addEventListener('pageshow', function (event) {
          if (event.persisted) {
            window.location.reload();
          }
        });

        // 2. 即時 Socket 雙向通訊：即使首頁開著不按重整，任何關主一旦儲存變更，首頁隊名秒級動態更新！
        const socket = io();
        socket.emit('join_lobby');
        socket.on('group_name_updated', function (data) {
          if (data && data.groupId !== undefined && data.groupName) {
            const el = document.getElementById('lobby-group-name-' + data.groupId);
            if (el) {
              el.innerText = data.groupName;
            }
          }
        });
      </script>
    </body>
    </html>
  `);
});

// 使用者手機端路徑: /:groupId/user
app.get('/:groupId/user', (req, res) => {
  const { groupId } = req.params;
  if (!rooms[groupId]) {
    return res.status(404).send('無效的組別編號 (僅支援 0 ~ 7 組)');
  }
  res.sendFile(path.join(__dirname, 'public', 'user.html'));
});

// 關主控制台路徑: /:groupId/admin
app.get('/:groupId/admin', (req, res) => {
  const { groupId } = req.params;
  if (!rooms[groupId]) {
    return res.status(404).send('無效的組別編號 (僅支援 0 ~ 7 組)');
  }
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// Socket.IO 即時雙向通訊
io.on('connection', (socket) => {

  // 首頁大廳加入專屬廣播頻道
  socket.on('join_lobby', () => {
    socket.join('lobby');
  });

  // 加入組別房間
  socket.on('join_room', (data, callback) => {
    const groupId = String(data.groupId || '0');
    if (!rooms[groupId]) {
      if (typeof callback === 'function') callback({ success: false, message: '組別不存在' });
      return;
    }

    const deviceId = String(data.deviceId || '').trim();
    const tabId = String(data.tabId || '').trim();
    const forceTakeover = Boolean(data.forceTakeover);

    // 嚴格檢查設備重複連線 (單一設備禁止同時多開瀏覽器分頁)
    if (deviceId) {
      const existing = activeDevices.get(deviceId);
      if (existing) {
        const existingSocket = io.sockets.sockets.get(existing.socketId);
        // 如果舊 Socket 還連線著且不是本 Socket
        if (existingSocket && existingSocket.connected && existing.socketId !== socket.id) {
          // 若是相同分頁重新整理 (tabId 一致) 或 使用者要求強制切換/接管此房間 (forceTakeover)
          if (existing.tabId === tabId || forceTakeover) {
            existingSocket.disconnect(true);
            activeDevices.delete(deviceId);
          } else {
            // 不同分頁且未要求強制接管 -> 顯示提示，精確帶入該房間自訂組名，並允許點擊按鈕切換
            const targetGroupName = (rooms[existing.groupId] && rooms[existing.groupId].groupName)
              ? rooms[existing.groupId].groupName
              : `第 ${existing.groupId} 組`;
            const roleName = existing.role === 'admin' ? '關主控制台' : '手機搶答端';
            const lockPayload = {
              success: false,
              reason: 'DEVICE_ALREADY_CONNECTED',
              activeGroup: existing.groupId,
              activeGroupName: targetGroupName,
              activeRole: existing.role,
              message: `本手機設備已在「${targetGroupName}（${roleName}）」連線中！<br>若您是更換房間，請點擊下方按鈕切換進入此處。`
            };
            if (typeof callback === 'function') callback(lockPayload);
            socket.emit('device_locked', lockPayload);
            return;
          }
        } else {
          activeDevices.delete(deviceId);
        }
      }
    }

    const room = rooms[groupId];

    if (data.role === 'admin') {
      // 驗證關主密碼
      if (data.password !== ADMIN_PASSWORD) {
        if (typeof callback === 'function') callback({ success: false, message: '密碼錯誤' });
        return;
      }
      socket.join(`room_${groupId}`);
      socket.data = { groupId, role: 'admin', deviceId, tabId };

      if (deviceId) {
        activeDevices.set(deviceId, {
          socketId: socket.id,
          tabId: tabId,
          groupId: groupId,
          role: 'admin',
          name: '關主',
          joinedAt: Date.now()
        });
      }

      if (typeof callback === 'function') {
        callback({ success: true, state: getRoomState(groupId) });
      }
    } else {
      // 闖關者加入
      const cleanName = (data.name || '闖關者').trim().substring(0, 16) || '闖關者';
      socket.join(`room_${groupId}`);
      socket.data = { groupId, role: 'user', name: cleanName, deviceId, tabId };
      room.users[socket.id] = { name: cleanName, joinedAt: Date.now(), deviceId };

      if (deviceId) {
        activeDevices.set(deviceId, {
          socketId: socket.id,
          tabId: tabId,
          groupId: groupId,
          role: 'user',
          name: cleanName,
          joinedAt: Date.now()
        });
      }

      socket.emit('room_state', getRoomState(groupId));
      io.to(`room_${groupId}`).emit('user_list_update', { users: room.users });

      if (typeof callback === 'function') {
        callback({ success: true, state: getRoomState(groupId) });
      }
    }
  });

  // 使用者更新暱稱
  socket.on('set_name', (data) => {
    if (!socket.data || socket.data.role !== 'user') return;
    const { groupId } = socket.data;
    const room = rooms[groupId];
    if (!room) return;

    const cleanName = (data.name || '').trim().substring(0, 16) || '闖關者';
    socket.data.name = cleanName;
    if (room.users[socket.id]) {
      room.users[socket.id].name = cleanName;
    }
    io.to(`room_${groupId}`).emit('user_list_update', { users: room.users });
  });

  // 關主設定本回合名額 (1 ~ 8)
  socket.on('admin_set_max_winners', (data) => {
    if (!socket.data || socket.data.role !== 'admin') return;
    const { groupId } = socket.data;
    const room = rooms[groupId];
    if (!room) return;

    const count = Math.max(1, Math.min(8, parseInt(data.maxWinners, 10) || 1));
    room.maxWinners = count;

    io.to(`room_${groupId}`).emit('room_state', getRoomState(groupId));
  });

  // 關主自訂組別名稱 (字數限制 10 字元以內)
  socket.on('admin_set_group_name', (data, callback) => {
    if (!socket.data || socket.data.role !== 'admin') return;
    const { groupId } = socket.data;
    const room = rooms[groupId];
    if (!room) return;

    let newName = (data.groupName || '').trim().substring(0, 10);
    if (!newName) {
      newName = `第 ${groupId} 組`;
    }
    room.groupName = newName;
    saveGroupNamesToFile(); // 永久保存至本機 JSON 檔案，重開機不遺失

    // 廣播給該房間內部成員
    io.to(`room_${groupId}`).emit('group_name_updated', {
      groupId: groupId,
      groupName: room.groupName
    });

    // 廣播給首頁大廳，即時同步更新大廳卡片名稱
    io.to('lobby').emit('group_name_updated', {
      groupId: groupId,
      groupName: room.groupName
    });

    if (typeof callback === 'function') {
      callback({ success: true, groupName: room.groupName });
    }
  });

  // 關主點擊「允許開通」 (請搶答)
  socket.on('admin_open', () => {
    if (!socket.data || socket.data.role !== 'admin') return;
    const { groupId } = socket.data;
    const room = rooms[groupId];
    if (!room) return;

    if (room.autoLockTimer) {
      clearTimeout(room.autoLockTimer);
      room.autoLockTimer = null;
    }

    room.status = 'OPEN';
    room.winners = [];
    room.openedAt = Date.now();

    // 清空未被冷凍者的狂點計數
    if (room.users) {
      Object.values(room.users).forEach(u => {
        u.spamCount = 0;
        u.lastTapTime = 0;
      });
    }

    // 60秒後無人搶答自動恢復為: ⚡ 允許開通 (請搶答)
    room.autoLockTimer = setTimeout(() => {
      if (room.status === 'OPEN' && room.winners.length === 0) {
        room.status = 'LOCKED';
        room.openedAt = null;
        room.autoLockTimer = null;

        if (room.users) {
          Object.values(room.users).forEach(u => {
            delete u.frozenUntil;
            u.spamCount = 0;
            u.lastTapTime = 0;
          });
        }

        io.to(`room_${groupId}`).emit('buzzer_reset', {
          status: 'LOCKED',
          reason: 'TIMEOUT_AUTO_RESET'
        });
      }
    }, 60000);

    io.to(`room_${groupId}`).emit('buzzer_opened', {
      status: 'OPEN',
      openedAt: room.openedAt
    });
  });

  // 關主點擊「重置恢復」 (下一輪解說待命) 或 60秒內點擊按鈕取消恢復
  socket.on('admin_reset', () => {
    if (!socket.data || socket.data.role !== 'admin') return;
    const { groupId } = socket.data;
    const room = rooms[groupId];
    if (!room) return;

    // 停止 60 秒計時
    if (room.autoLockTimer) {
      clearTimeout(room.autoLockTimer);
      room.autoLockTimer = null;
    }

    room.status = 'LOCKED';
    room.winners = [];
    room.openedAt = null;

    // 清空所有使用者的結冰冷凍懲罰時間與狂點計數
    if (room.users) {
      Object.values(room.users).forEach(u => {
        delete u.frozenUntil;
        u.spamCount = 0;
        u.lastTapTime = 0;
      });
    }

    io.to(`room_${groupId}`).emit('buzzer_reset', {
      status: 'LOCKED'
    });
  });

  // 使用者按下搶答按鈕
  socket.on('buzz', () => {
    if (!socket.data || socket.data.role !== 'user') return;
    const { groupId } = socket.data;
    const room = rooms[groupId];
    if (!room) return;

    const user = room.users[socket.id];
    const now = Date.now();

    // 1. 檢查是否處於結冰冷凍懲罰中 (連點懲罰防範)
    if (user && user.frozenUntil && now < user.frozenUntil) {
      const remainingMs = user.frozenUntil - now;
      socket.emit('buzz_error', {
        reason: 'FROZEN',
        remainingMs: remainingMs,
        message: `⚠️ 結冰冷凍中（剩餘 ${(remainingMs / 1000).toFixed(1)} 秒），搶答無效！`
      });
      return;
    }

    // 2. 偷跑判斷 (未開通時按下)
    if (room.status !== 'OPEN') {
      if (!user) return;

      const SPAM_INTERVAL_MS = 250;     // 每下間隔需在 250ms 內
      const REQUIRED_SPAM_COUNT = 3;    // 連續狂點 3 下才觸發冰凍

      if (user.lastTapTime && (now - user.lastTapTime <= SPAM_INTERVAL_MS)) {
        user.spamCount = (user.spamCount || 1) + 1;
      } else {
        user.spamCount = 1;
      }
      user.lastTapTime = now;

      // 檢查是否達到連續狂點 3 下
      if (user.spamCount >= REQUIRED_SPAM_COUNT) {
        const penaltyMs = 2000;
        user.frozenUntil = now + penaltyMs;
        user.spamCount = 0; // 重置狂點計數
        user.lastTapTime = 0;
        socket.emit('buzz_error', {
          reason: 'EARLY_BUZZ_FROZEN',
          durationMs: penaltyMs,
          message: '⚠️ 偵測到連續狂點！按鈕結冰冷凍 2 秒！'
        });
        return;
      } else {
        // 未達連續 3 下 (點一下或間隔過長)：不冰凍！維持正常偷跑提示，外環維持旋轉
        socket.emit('buzz_error', {
          reason: 'LOCKED',
          spamCount: user.spamCount,
          message: '⚠️ 關主尚未允許開通，搶答無效！'
        });
        return;
      }
    }

    // 3. 正常開通後的搶答：清空偷跑計數
    if (user) {
      user.spamCount = 0;
      user.lastTapTime = 0;
    }

    // 檢查是否已在錄取榜單中
    const alreadyWon = room.winners.some((w) => w.id === socket.id);
    if (alreadyWon) return;

    // 名額已滿防護
    if (room.winners.length >= room.maxWinners) {
      socket.emit('buzz_error', {
        reason: 'FULL',
        message: '名額已滿，搶答結束！'
      });
      return;
    }

    // 記錄勝出者 (後端時間戳精準毫秒裁定)
    const rank = room.winners.length + 1;
    const deltaMs = room.openedAt ? (now - room.openedAt) : 0;

    const winner = {
      id: socket.id,
      name: socket.data.name || '闖關者',
      buzzTime: now,
      deltaMs: deltaMs,
      rank: rank
    };

    room.winners.push(winner);

    // 有人搶答成功，立即停止 60 秒無人搶答自動重置計時
    if (room.autoLockTimer) {
      clearTimeout(room.autoLockTimer);
      room.autoLockTimer = null;
    }

    // 單獨通知中獎者本人：觸發 750ms 銀白~黃交替高頻閃爍動畫
    socket.emit('you_won', {
      rank: winner.rank,
      name: winner.name,
      deltaMs: winner.deltaMs
    });

    // 廣播給房間所有人 (關主端即時呈現該名字，其他使用者知曉現況)
    io.to(`room_${groupId}`).emit('buzz_update', {
      winners: room.winners,
      maxWinners: room.maxWinners,
      status: room.status
    });

    // 達標即結算
    if (room.winners.length >= room.maxWinners) {
      room.status = 'FINISHED';
      io.to(`room_${groupId}`).emit('buzzer_finished', {
        winners: room.winners,
        maxWinners: room.maxWinners
      });
    }
  });

  // 連線中斷處理
  socket.on('disconnect', () => {
    // 釋放設備在線狀態
    if (socket.data && socket.data.deviceId) {
      const existing = activeDevices.get(socket.data.deviceId);
      if (existing && existing.socketId === socket.id) {
        activeDevices.delete(socket.data.deviceId);
      }
    }

    if (socket.data && socket.data.groupId && socket.data.role === 'user') {
      const { groupId } = socket.data;
      const room = rooms[groupId];
      if (room && room.users[socket.id]) {
        delete room.users[socket.id];
        io.to(`room_${groupId}`).emit('user_list_update', { users: room.users });
      }
    }
  });
});

// 啟動伺服器
server.listen(PORT, '0.0.0.0', () => {
  console.log(`=================================================`);
  console.log(`❄️  成語急轉彎 多組即時搶答系統已啟動`);
  console.log(`🌐 本地存取網址: http://localhost:${PORT}`);
  console.log(`📡 預設支援 8 組房間: 0 ~ 7`);
  console.log(`🛡️ 關主預設密碼: ${ADMIN_PASSWORD}`);
  console.log(`=================================================`);
});
